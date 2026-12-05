# Library Tracker System — Module 5 (Room Booking) & Module 6 (Events) source

> **Read-only reference.** This document is a copy of the project's code so it can be read or printed in one place.
> It is not run by the app and is **not** pasted into Supabase. The working code is in the project folder
> (`js/`, `pages/`, `database/`, `supabase/functions/`); the database part is installed with
> `database/complete-setup.sql` (new project) or `database/upgrades/upgrade-modules-3-to-6.sql` (your project).
> If a file here and the project ever differ, the project file is the one that runs.

| File | What it does |
|---|---|
| `database/01-tables.sql` | The Module 5 and 6 tables (from `database/01-tables.sql`). |
| `database/04-library-business-functions.sql` | Room timeslots, booking rules, maintenance notices, new rooms; host / edit / cancel events, registration, feedback. |
| `js/modules/module-5-facilities-and-room-booking.js` | Module 5 logic and validation. |
| `js/pages/shared/facility-map-page.js` | 5.1–5.5 Student / 5.2, 5.5 Staff: book, availability, digital map, my bookings. |
| `pages/shared/facility-map.html` | Room Booking page. |
| `js/pages/staff/facility-management-page.js` | 5.1, 5.3, 5.4 Staff: add room, maintenance notice, delete booking. |
| `pages/staff/facility-management.html` | Facility Management page. |
| `js/modules/module-6-events-and-workshops.js` | Module 6 logic and validation. |
| `js/pages/shared/events-page.js` | 6.1–6.4 Student: register, details, cancel, feedback. |
| `pages/shared/events.html` | Events & Workshops page. |
| `js/pages/staff/event-management-page.js` | 6.1–6.4 Staff: host, records, edit, cancel events. |
| `pages/staff/event-management.html` | Event Management page. |

---

## Tables `facilities`, `facility_bookings`, `facility_maintenance_periods`, `user_notifications`, `events`, `event_registrations`, `event_feedback`

The Module 5 and 6 tables (from `database/01-tables.sql`).

```sql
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

create table public.user_notifications (
  id                    uuid primary key default gen_random_uuid(),
  user_id               uuid not null references public.profiles (id) on delete cascade,
  notification_title    text not null,
  notification_message  text not null,
  is_read               boolean not null default false,
  created_at            timestamptz not null default now()
);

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
```

## Module 5 & 6 functions (`database/04-library-business-functions.sql`)

Room timeslots, booking rules, maintenance notices, new rooms; host / edit / cancel events, registration, feedback.

```sql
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
```

## `js/modules/module-5-facilities-and-room-booking.js`

Module 5 logic and validation.

```javascript
/**
 * =====================================================================
 * MODULE 5 — Facility & Study Room Booking
 * Data and validation for flowcharts 5.1 – 5.5 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   5.1 Student Create Room Booking        → retrieveFacilities, checkSelectedRoomStillAvailable, bookRoom
 *   5.1 Staff   Add New Room               → validateRoomDetails, checkRoomNameAndLocation, createNewRoom
 *   5.2 Both    View Room Availability     → retrieveFacilities, retrieveRoomTimeslots, buildTimeslotRows
 *   5.3 Student Edit Booking Date & Time   → retrieveRoomTimeslots, updateBookingPeriod
 *   5.3 Staff   Maintenance Notice         → createMaintenanceNotice
 *   5.4 Student Cancel Room Booking        → cancelRoomBooking
 *   5.4 Staff   Delete Room Booking        → retrieveBookingsForDate, deleteRoomBooking
 *   5.5 Both    Digital Map                → retrieveFacilities, MAP_LEVELS, STATIC_FLOOR_ZONES
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { createLibraryTimestamp } from '../core/user-interface-helpers.js';

export const FACILITY_TYPE_LABELS = {
  study_room: 'Study room', discussion_room: 'Discussion room', computer_lab: 'Computer lab', quiet_zone: 'Quiet zone', event_hall: 'Event hall',
};
export const MAINTENANCE_ISSUE_LABELS = {
  air_conditioning: 'Air-conditioning', electrical_and_lighting: 'Electrical & lighting', projector_or_screen: 'Projector or screen',
  furniture: 'Furniture', cleaning: 'Cleaning', others: 'Others',
};
export const MAP_LEVELS = [1, 2, 3];
export const MAXIMUM_BOOKING_DAYS_AHEAD = 14;

/** Fixed parts of each floor on the digital map (not rooms, just for orientation). Positions are % of the map. */
export const STATIC_FLOOR_ZONES = {
  1: [
    { label: 'Book stacks A–B', left: 2, top: 36, width: 78, height: 24, isShelf: true },
    { label: 'Service counter', left: 36, top: 66, width: 26, height: 14 },
    { label: '⬇ Entrance', left: 40, top: 86, width: 18, height: 10 },
  ],
  2: [
    { label: 'Book stacks C–F', left: 2, top: 36, width: 96, height: 24, isShelf: true },
    { label: 'Open reading area', left: 2, top: 66, width: 60, height: 30 },
    { label: 'Lifts & stairs', left: 66, top: 66, width: 32, height: 30 },
  ],
  3: [
    { label: 'Journals & theses', left: 2, top: 36, width: 96, height: 24, isShelf: true },
    { label: 'Lifts & stairs', left: 66, top: 66, width: 32, height: 30 },
  ],
};

/* ---------------------------------------------------------------------
   Shared: "Check / Retrieve data from Facility & Study Room Database"
   --------------------------------------------------------------------- */

/** All rooms and zones, by level then name. */
export async function retrieveFacilities() {
  const { data: facilities, error } = await supabaseClient.from('facilities').select('*').order('floor_level').order('facility_name');
  if (error) throw error;
  return facilities;
}

/** Booked and maintenance periods for one day (times only — students never see who booked). */
export async function retrieveRoomTimeslots(dateString) {
  const { data: scheduleRows, error } = await supabaseClient.rpc('get_facility_schedule', { p_booking_date: dateString });
  if (error) throw error;
  return scheduleRows || [];
}

/** The library's opening hours as a list, e.g. [8, 9, …, 21]. */
export function getOpeningHours(libraryPolicies) {
  const openingHours = [];
  for (let hour = libraryPolicies.library_opening_hour; hour < libraryPolicies.library_closing_hour; hour++) {
    openingHours.push(hour);
  }
  return openingHours;
}

/** State of one hour for one room: 'free', 'booked', 'mine', 'maintenance' or 'past'. */
export function getSlotState(scheduleRows, facilityId, dateString, hour) {
  const slotStart = new Date(createLibraryTimestamp(dateString, hour));
  const slotEnd = new Date(slotStart.getTime() + 60 * 60 * 1000);
  for (const scheduleRow of scheduleRows) {
    const overlapsThisHour = scheduleRow.facility_id === facilityId
      && new Date(scheduleRow.slot_start) < slotEnd && new Date(scheduleRow.slot_end) > slotStart;
    if (!overlapsThisHour) continue;
    if (scheduleRow.slot_type === 'maintenance') return 'maintenance';
    return scheduleRow.is_my_booking ? 'mine' : 'booked';
  }
  if (slotStart <= new Date()) return 'past';
  return 'free';
}

/** Rows for a timeslot table: one row per bookable room, one state per opening hour. */
export function buildTimeslotRows(facilities, scheduleRows, dateString, libraryPolicies) {
  const timeslotRows = [];
  for (const facility of facilities) {
    if (!facility.is_bookable) continue;
    const slotStates = [];
    for (const hour of getOpeningHours(libraryPolicies)) {
      let slotState = getSlotState(scheduleRows, facility.id, dateString, hour);
      if (facility.facility_status !== 'available') slotState = 'maintenance';
      slotStates.push({ hour, slotState });
    }
    timeslotRows.push({ facility, slotStates });
  }
  return timeslotRows;
}

/** Rooms of one type ('' means every type). */
export function filterFacilitiesByRoomType(facilities, roomType) {
  if (!roomType) return facilities;
  return facilities.filter((facility) => facility.facility_type === roomType);
}

/* ---------------------------------------------------------------------
   5.1 Student — Create Room Booking
   --------------------------------------------------------------------- */

/** Decision "Is Selected Room Still Available?" — checks fresh data from the database. Returns { isAvailable, reason }. */
export async function checkSelectedRoomStillAvailable(facilityId, dateString, startHour, durationHours) {
  const latestScheduleRows = await retrieveRoomTimeslots(dateString);
  for (let hour = startHour; hour < startHour + durationHours; hour++) {
    const slotState = getSlotState(latestScheduleRows, facilityId, dateString, hour);
    if (slotState === 'booked' || slotState === 'mine') return { isAvailable: false, reason: `the ${hour}:00 slot is already booked` };
    if (slotState === 'maintenance') return { isAvailable: false, reason: `the ${hour}:00 slot is closed for maintenance` };
    if (slotState === 'past') return { isAvailable: false, reason: `the ${hour}:00 slot has already passed` };
  }
  return { isAvailable: true, reason: '' };
}

/** "Book Room" + "Update Booked Room to Facility & Study Room Database". Returns the new booking id. */
export async function bookRoom(facilityId, dateString, startHour, durationHours, bookingPurpose) {
  const { data: newBookingId, error } = await supabaseClient.rpc('book_facility', {
    p_facility_id: facilityId,
    p_booking_start: createLibraryTimestamp(dateString, startHour),
    p_booking_end: createLibraryTimestamp(dateString, startHour + durationHours),
    p_booking_purpose: bookingPurpose || null,
  });
  if (error) throw error;
  return newBookingId;
}

/** True when the database said the room was taken (the "No" branch of "Is Selected Room Still Available?"). */
export function isRoomAlreadyBookedError(bookingError) {
  return /already booked/i.test(bookingError?.message || '');
}

/* ---------------------------------------------------------------------
   5.3 / 5.4 Student — My bookings
   --------------------------------------------------------------------- */

/** The student's upcoming confirmed bookings and their recently cancelled ones (with the reason). */
export async function retrieveOwnBookings(userId) {
  const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const { data: bookings, error } = await supabaseClient
    .from('facility_bookings')
    .select('id, facility_id, booking_start, booking_end, booking_purpose, booking_status, cancellation_reason, cancelled_by, facilities(facility_name, facility_code, floor_level)')
    .eq('user_id', userId)
    .gt('booking_end', twoWeeksAgo)
    .order('booking_start');
  if (error) throw error;
  const now = new Date();
  return {
    upcomingBookings: bookings.filter((booking) => booking.booking_status === 'confirmed' && new Date(booking.booking_end) > now),
    cancelledBookings: bookings.filter((booking) => booking.booking_status === 'cancelled'),
  };
}

/** 5.3 Student: "Update Selected Period to Facility & Study Room Timeslots". */
export async function updateBookingPeriod(bookingId, dateString, startHour, durationHours) {
  const { data, error } = await supabaseClient.rpc('update_facility_booking_time', {
    p_booking_id: bookingId,
    p_booking_start: createLibraryTimestamp(dateString, startHour),
    p_booking_end: createLibraryTimestamp(dateString, startHour + durationHours),
  });
  if (error) throw error;
  return data;
}

/** 5.4 Student: "Delete Selected Booking" (kept as cancelled, with the student's reason). */
export async function cancelRoomBooking(bookingId, cancellationReason) {
  const { data, error } = await supabaseClient.rpc('cancel_facility_booking', {
    p_booking_id: bookingId,
    p_cancellation_reason: cancellationReason,
  });
  if (error) throw error;
  return data;
}

/** "Write reason of deletion" must say something. Returns an error message or ''. */
export function validateReason(reasonText) {
  if ((reasonText || '').trim().length < 3) return 'Please write the reason (at least 3 characters).';
  return '';
}

/* ---------------------------------------------------------------------
   5.1 Staff — Add New Facilities & Study Room
   --------------------------------------------------------------------- */

/** Decision "All Details Valid?" (5.1 Staff). Returns { fieldName: message } — empty when valid. */
export function validateRoomDetails(roomDetails) {
  const validationErrors = {};
  const capacity = Number(roomDetails.capacity);
  if ((roomDetails.facility_name || '').trim().length < 3) validationErrors.facility_name = 'Enter a room name (at least 3 characters).';
  if (!FACILITY_TYPE_LABELS[roomDetails.facility_type]) validationErrors.facility_type = 'Choose a room type.';
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) validationErrors.capacity = 'Capacity must be a whole number from 1 to 200.';
  if ((roomDetails.amenities || '').trim().length < 3) validationErrors.amenities = 'List the equipment in the room.';
  if (!MAP_LEVELS.includes(Number(roomDetails.floor_level))) validationErrors.floor_level = 'Choose level 1, 2 or 3.';
  if ((roomDetails.facility_location || '').trim().length < 3) validationErrors.facility_location = 'Describe where the room is (e.g. North wing, room 8).';
  return validationErrors;
}

/** "Check Facilities & Study Room Database" → { isNameUsed, isLocationUsed }. */
export async function checkRoomNameAndLocation(roomDetails) {
  const { data, error } = await supabaseClient.rpc('check_room_name_and_location', {
    p_facility_name: roomDetails.facility_name,
    p_floor_level: Number(roomDetails.floor_level),
    p_facility_location: roomDetails.facility_location,
  });
  if (error) throw error;
  return { isNameUsed: data.is_name_used, isLocationUsed: data.is_location_used };
}

/** "Create New Room" → "Update New Room Facility ID" → "Update New Room to Facility & Study Room Database". */
export async function createNewRoom(roomDetails) {
  const { data, error } = await supabaseClient.rpc('create_facility_room', {
    p_facility_name: roomDetails.facility_name,
    p_facility_type: roomDetails.facility_type,
    p_capacity: Number(roomDetails.capacity),
    p_equipment: roomDetails.amenities,
    p_floor_level: Number(roomDetails.floor_level),
    p_facility_location: roomDetails.facility_location,
  });
  if (error) throw error;
  return data; // { facility_id, facility_code }
}

/* ---------------------------------------------------------------------
   5.3 Staff — Maintenance Notice for Students
   --------------------------------------------------------------------- */

/**
 * "Check Facilities & Study Room Database" → "Did selected period bump any bookings?" → "Auto Inform students"
 * → "Update Selected Period to Facility & Study Room Timeslots" (all in one database transaction).
 * Returns { maintenance_id, bumped_booking_count, issue_text }.
 */
export async function createMaintenanceNotice(noticeDetails) {
  const { data, error } = await supabaseClient.rpc('create_maintenance_notice', {
    p_facility_id: noticeDetails.facility_id,
    p_maintenance_start: createLibraryTimestamp(noticeDetails.maintenance_date, Number(noticeDetails.start_hour)),
    p_maintenance_end: createLibraryTimestamp(noticeDetails.maintenance_date, Number(noticeDetails.end_hour)),
    p_maintenance_issue: noticeDetails.maintenance_issue,
    p_other_issue_details: noticeDetails.maintenance_issue === 'others' ? noticeDetails.other_issue_details : null,
  });
  if (error) throw error;
  return data;
}

/** Maintenance periods that have not finished yet (staff list). */
export async function retrieveUpcomingMaintenancePeriods() {
  const { data, error } = await supabaseClient
    .from('facility_maintenance_periods')
    .select('*, facilities(facility_name, floor_level)')
    .gt('maintenance_end', new Date().toISOString())
    .order('maintenance_start');
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   5.4 Staff — Delete Room Booking
   --------------------------------------------------------------------- */

/** All bookings that start on one day, optionally for one room and one status. */
export async function retrieveBookingsForDate(dateString, facilityId, bookingStatus) {
  let bookingsQuery = supabaseClient
    .from('facility_bookings')
    .select('*, facilities(facility_name, facility_code), profiles(full_name, library_identifier)')
    .gte('booking_start', createLibraryTimestamp(dateString, 0))
    .lt('booking_start', new Date(new Date(createLibraryTimestamp(dateString, 0)).getTime() + 24 * 60 * 60 * 1000).toISOString())
    .order('booking_start');
  if (facilityId) bookingsQuery = bookingsQuery.eq('facility_id', facilityId);
  if (bookingStatus) bookingsQuery = bookingsQuery.eq('booking_status', bookingStatus);
  const { data, error } = await bookingsQuery;
  if (error) throw error;
  return data;
}

/** "Delete Selected Booking" → "Inform Students with Selected Booking". */
export async function deleteRoomBooking(bookingId, deletionReason) {
  const { data, error } = await supabaseClient.rpc('delete_facility_booking', {
    p_booking_id: bookingId,
    p_deletion_reason: deletionReason,
  });
  if (error) throw error;
  return data;
}
```

## `js/pages/shared/facility-map-page.js`

5.1–5.5 Student / 5.2, 5.5 Staff: book, availability, digital map, my bookings.

```javascript
/**
 * MODULE 5 — Facility & Study Room Booking (students and staff)
 *   5.1 Student  Create Facilities & Study Room Booking
 *   5.2 Both     View Room Availability & Bookings
 *   5.3 Student  Edit Bookings Date & Time
 *   5.4 Student  Cancel Room Bookings
 *   5.5 Both     Digital Map
 * Staff see 5.2 and 5.5 here; their own flowcharts (5.1, 5.3, 5.4 Staff) are on Facility Management.
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FACILITY_TYPE_LABELS, MAP_LEVELS, MAXIMUM_BOOKING_DAYS_AHEAD, STATIC_FLOOR_ZONES, bookRoom, buildTimeslotRows, cancelRoomBooking,
  checkSelectedRoomStillAvailable, filterFacilitiesByRoomType, getOpeningHours, isRoomAlreadyBookedError,
  retrieveFacilities, retrieveOwnBookings, retrieveRoomTimeslots, updateBookingPeriod, validateReason,
} from '../../modules/module-5-facilities-and-room-booking.js';
import {
  confirmAction, createFormSubmissionWaiter, escapeHtml, fetchLibraryPolicies, formatDate, formatTime, getErrorMessage,
  getLibraryTodayDateString, icon, openModal, refreshIcons, renderEmptyState, setButtonLoading, setupTabs, showToast, waitForAnswerButton,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadRoomBookingHistory } from '../../core/history-sources.js';

// Start → Staff/Student Opens Facility & Study Room Booking
const userProfile = await startProtectedPage({ activePageKey: 'facility-map', pageTitle: 'Facility & Study Room Booking' });
const isStaffUser = isStaffProfile(userProfile);
const libraryPolicies = await fetchLibraryPolicies();
const todayDateString = getLibraryTodayDateString();
const SLOT_STATE_LABELS = { free: 'Free', booked: 'Booked', mine: 'Your booking', maintenance: 'Maintenance', past: 'Passed' };

const { selectTab } = setupTabs(document.getElementById('facility-page-tabs'));
if (isStaffUser) {
  // Staff book, edit and cancel from Facility Management, so only 5.2 and 5.5 are shown here
  document.getElementById('book-room-tab').hidden = true;
  document.getElementById('my-bookings-tab').hidden = true;
  document.getElementById('manage-facilities-link').hidden = false;
  selectTab(document.getElementById('availability-tab'));
} else if (window.location.hash === '#my-bookings') {
  selectTab(document.getElementById('my-bookings-tab'));
}
document.getElementById('booking-rules-text').textContent =
  `Open ${libraryPolicies.library_opening_hour}:00–${libraryPolicies.library_closing_hour}:00. Book in 1-hour slots, up to ${libraryPolicies.maximum_booking_hours_per_day} hour(s) per day, up to ${MAXIMUM_BOOKING_DAYS_AHEAD} days ahead.`;

let allFacilities = [];

function formatHour(hour) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function showMessage(containerElement, message, variant = 'is-danger') {
  containerElement.innerHTML = message
    ? `<div class="notice ${variant}" style="margin:0.75rem 0">${icon(variant === 'is-success' ? 'circle-check' : 'circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

/** A rooms × hours table. The selected room (if any) is underlined. */
function renderTimeslotTable(timeslotRows, selectedFacilityId = null) {
  if (timeslotRows.length === 0) return renderEmptyState({ iconName: 'door-closed', title: 'No bookable rooms of this type' });
  const openingHours = getOpeningHours(libraryPolicies);
  let tableHtml = `<table class="timeslot-table"><caption class="visually-hidden">Room timeslots</caption><thead><tr><th scope="col">Room</th>`;
  for (const hour of openingHours) tableHtml += `<th scope="col">${hour}</th>`;
  tableHtml += '</tr></thead><tbody>';
  for (const timeslotRow of timeslotRows) {
    const facility = timeslotRow.facility;
    tableHtml += `<tr class="timeslot-row ${facility.id === selectedFacilityId ? 'is-selected' : ''}">
      <th scope="row">${escapeHtml(facility.facility_name)}<br><small class="text-muted">Level ${facility.floor_level} · ${facility.capacity} seats</small></th>`;
    for (const slot of timeslotRow.slotStates) {
      tableHtml += `<td class="timeslot-cell is-${slot.slotState}" title="${formatHour(slot.hour)} ${SLOT_STATE_LABELS[slot.slotState]}"><span class="visually-hidden">${formatHour(slot.hour)} ${SLOT_STATE_LABELS[slot.slotState]}</span></td>`;
    }
    tableHtml += '</tr>';
  }
  return tableHtml + '</tbody></table>';
}

/* =====================================================================
   Flowchart 5.1 Student — Create Facilities & Study Room Booking
   Check Facilities & Study Room Database → Select Available Room, Date & Time → Is Selected Room Still Available?
     No  → Display Room is Already Booked → back to Select Available Room, Date & Time
     Yes → Book Room → Update Booked Room to Facility & Study Room Database → Display Room Booked → End
   ===================================================================== */
const bookingForm = document.getElementById('room-booking-form');
const bookingRoomSelect = document.getElementById('booking-room-select');
const bookingDateInput = document.getElementById('booking-date-input');
const bookingStartSelect = document.getElementById('booking-start-select');
const bookingDurationSelect = document.getElementById('booking-duration-select');
const roomBookingMessage = document.getElementById('room-booking-message');
const bookingFormWaiter = createFormSubmissionWaiter(bookingForm);

bookingDateInput.value = todayDateString;
bookingDateInput.min = todayDateString;
bookingDateInput.max = getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD);
for (const hour of getOpeningHours(libraryPolicies)) bookingStartSelect.innerHTML += `<option value="${hour}">${formatHour(hour)}</option>`;
for (let hours = 1; hours <= libraryPolicies.maximum_booking_hours_per_day; hours++) bookingDurationSelect.innerHTML += `<option value="${hours}">${hours} hour${hours > 1 ? 's' : ''}</option>`;

/** Shows the chosen room's timeslots for the chosen date, so the student can see what is free. */
async function showSelectedRoomTimeslots() {
  const selectedFacility = allFacilities.find((facility) => facility.id === bookingRoomSelect.value);
  const timeslotsElement = document.getElementById('selected-room-timeslots');
  if (!selectedFacility || !bookingDateInput.value) { timeslotsElement.innerHTML = ''; return; }
  const scheduleRows = await retrieveRoomTimeslots(bookingDateInput.value);
  timeslotsElement.innerHTML = `<p class="form-label">${escapeHtml(selectedFacility.facility_name)} on ${formatDate(bookingDateInput.value)}</p>
    <div class="table-wrapper">${renderTimeslotTable(buildTimeslotRows([selectedFacility], scheduleRows, bookingDateInput.value, libraryPolicies))}</div>`;
}
bookingRoomSelect.addEventListener('change', showSelectedRoomTimeslots);
bookingDateInput.addEventListener('change', showSelectedRoomTimeslots);

async function createRoomBookingFlow() {
  // Check Facilities & Study Room Database (rooms that can be booked online and are open)
  allFacilities = await retrieveFacilities();
  bookingRoomSelect.innerHTML = '<option value="">Choose a room…</option>';
  for (const facility of allFacilities) {
    if (!facility.is_bookable || facility.facility_status !== 'available') continue;
    bookingRoomSelect.innerHTML += `<option value="${facility.id}">${escapeHtml(facility.facility_name)} · Level ${facility.floor_level} · ${facility.capacity} seats</option>`;
  }

  // The "No" arrow of "Is Selected Room Still Available?" returns to this loop
  while (true) {
    // Input: Select Available Room, Date & Time
    const bookingChoice = await bookingFormWaiter.nextSubmission();
    if (bookingChoice === null) return;
    const validationErrors = {};
    if (!bookingChoice.facility_id) validationErrors.facility_id = 'Choose a room.';
    if (!bookingChoice.booking_date) validationErrors.booking_date = 'Choose a date.';
    showFieldErrors(bookingForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) continue;

    const facilityId = bookingChoice.facility_id;
    const startHour = Number(bookingChoice.start_hour);
    const durationHours = Number(bookingChoice.duration_hours);
    const bookButton = document.getElementById('book-room-button');
    setButtonLoading(bookButton, true, 'Checking…');

    // Decision: Is Selected Room Still Available? (fresh data, and the booking must end by closing time)
    let availability = { isAvailable: false, reason: `the library closes at ${formatHour(libraryPolicies.library_closing_hour)}` };
    if (startHour + durationHours <= libraryPolicies.library_closing_hour) {
      availability = await checkSelectedRoomStillAvailable(facilityId, bookingChoice.booking_date, startHour, durationHours);
    }
    if (!availability.isAvailable) {
      // No → Display Room is Already Booked → back to Select Available Room, Date & Time
      setButtonLoading(bookButton, false);
      showMessage(roomBookingMessage, `Room is already booked: ${availability.reason}. Please choose another room, date or time.`);
      await showSelectedRoomTimeslots();
      continue;
    }

    try {
      // Yes → Book Room → Update Booked Room to Facility & Study Room Database
      await bookRoom(facilityId, bookingChoice.booking_date, startHour, durationHours, bookingChoice.booking_purpose);
    } catch (bookingError) {
      setButtonLoading(bookButton, false);
      // Someone may have taken the slot a moment ago — that is still the "No" branch
      const message = isRoomAlreadyBookedError(bookingError) ? getErrorMessage(bookingError) : `Could not book: ${getErrorMessage(bookingError)}`;
      showMessage(roomBookingMessage, message);
      await showSelectedRoomTimeslots();
      continue;
    }

    // Output: Display Room Booked → End
    setButtonLoading(bookButton, false);
    const bookedFacility = allFacilities.find((facility) => facility.id === facilityId);
    showMessage(roomBookingMessage, `Room booked: ${bookedFacility.facility_name}, ${formatDate(bookingChoice.booking_date)} ${formatHour(startHour)}–${formatHour(startHour + durationHours)}.`, 'is-success');
    showToast(`Room booked: ${bookedFacility.facility_name}.`);
    await showSelectedRoomTimeslots();
    loadMyBookings();
    return;
  }
}

/** Keeps the booking form ready for the next booking after each run of flowchart 5.1. */
async function keepRoomBookingFlowRunning() {
  while (true) {
    try {
      await createRoomBookingFlow();
    } catch (flowError) {
      showMessage(roomBookingMessage, getErrorMessage(flowError));
    }
  }
}

/* =====================================================================
   Flowchart 5.2 Staff/Student — View Room Availability & Bookings
   Retrieve data → Display Today's Facility & Study Room Timeslots → loop:
     Search and Filter by Date? Yes → Display Date Timeslots
       No → Search and Filter by Room Type? Yes → Display Room Type Timeslots
     End Searching? No → back to the filters; Yes → End
   ===================================================================== */
const availabilityForm = document.getElementById('availability-search-form');
const availabilityDateInput = document.getElementById('availability-date-input');
const availabilityRoomTypeSelect = document.getElementById('availability-room-type-select');
const availabilityContainer = document.getElementById('availability-container');
const availabilityFormWaiter = createFormSubmissionWaiter(availabilityForm);

availabilityDateInput.min = todayDateString;
availabilityDateInput.max = getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD);
availabilityRoomTypeSelect.innerHTML = '<option value="">All room types</option>';
for (const [facilityType, label] of Object.entries(FACILITY_TYPE_LABELS)) {
  availabilityRoomTypeSelect.innerHTML += `<option value="${facilityType}">${label}</option>`;
}

let shownAvailabilityDate = todayDateString;
let shownAvailabilityRoomType = '';

async function displayAvailabilityTimeslots(headingText) {
  const scheduleRows = await retrieveRoomTimeslots(shownAvailabilityDate);
  const shownFacilities = filterFacilitiesByRoomType(allFacilities, shownAvailabilityRoomType);
  document.getElementById('availability-heading').textContent = headingText;
  availabilityContainer.innerHTML = renderTimeslotTable(buildTimeslotRows(shownFacilities, scheduleRows, shownAvailabilityDate, libraryPolicies));
  refreshIcons();
}

async function viewRoomAvailabilityFlow() {
  // Retrieve data from Facility & Study Room Database
  allFacilities = await retrieveFacilities();

  // Output: Display Today's Facility & Study Room Timeslots
  shownAvailabilityDate = todayDateString;
  shownAvailabilityRoomType = '';
  availabilityDateInput.value = todayDateString;
  availabilityRoomTypeSelect.value = '';
  availabilityForm.querySelectorAll('input, select, button').forEach((formControl) => { formControl.disabled = false; });
  await displayAvailabilityTimeslots(`Today's timeslots (${formatDate(todayDateString)})`);

  // The "No" arrow of "End Searching?" returns to this loop
  while (true) {
    const searchValues = await availabilityFormWaiter.nextSubmission();
    // Decision: End Searching? Yes → End
    if (searchValues === null) break;

    if (searchValues.search_date && searchValues.search_date !== shownAvailabilityDate) {
      // Decision: Search and Filter by Date? Yes → Display Date Timeslots
      shownAvailabilityDate = searchValues.search_date;
      shownAvailabilityRoomType = searchValues.room_type;
      await displayAvailabilityTimeslots(`Timeslots for ${formatDate(shownAvailabilityDate)}`);
    } else if (searchValues.room_type !== shownAvailabilityRoomType) {
      // No → Search and Filter by Room Type? Yes → Display Room Type Timeslots
      shownAvailabilityRoomType = searchValues.room_type;
      const roomTypeLabel = FACILITY_TYPE_LABELS[shownAvailabilityRoomType] || 'All room types';
      await displayAvailabilityTimeslots(`${roomTypeLabel} timeslots for ${formatDate(shownAvailabilityDate)}`);
    }
    // No filter changed → nothing new to show; End Searching? No → back to the filters
  }

  // End: the filters stay disabled until the user starts a new search
  availabilityForm.querySelectorAll('input, select, #search-availability-button').forEach((formControl) => { formControl.disabled = true; });
  document.getElementById('availability-heading').innerHTML = 'Searching ended. <button type="button" class="button button-ghost button-small" id="search-again-button">Search again</button>';
}

document.getElementById('end-searching-button').addEventListener('click', () => availabilityFormWaiter.cancelPendingSubmission());
document.getElementById('availability-heading').addEventListener('click', (event) => {
  if (event.target.closest('#search-again-button')) viewRoomAvailabilityFlow();
});

/* =====================================================================
   Flowchart 5.5 Staff/Students — Digital Map
   Retrieve Map and Facilities Location → Map Level 1? Yes → Display Map Level 1
     No → Map Level 2? Yes → Display Map Level 2; No → Display Map Level 3
   → Facility Selected? Yes → Display Room Type Timeslots → End; No → End
   ===================================================================== */
const floorMapElement = document.getElementById('floor-map');
const mapRoomTimeslotsElement = document.getElementById('map-room-timeslots');
let selectedMapLevel = 1;
let mapRunNumber = 0;          // a newer run (another level) makes an older run stop waiting
let selectedMapFacilityId = null;

function getMapZoneClass(facility) {
  if (!facility.is_bookable) return 'is-not-bookable';
  if (facility.facility_status !== 'available') return 'is-unavailable';
  return 'is-available';
}

function displayMapLevel(mapLevel) {
  let mapHtml = '';
  for (const staticZone of STATIC_FLOOR_ZONES[mapLevel] || []) {
    mapHtml += `<div class="floor-map-zone is-static ${staticZone.isShelf ? 'is-shelf' : ''}" aria-hidden="true"
      style="left:${staticZone.left}%;top:${staticZone.top}%;width:${staticZone.width}%;height:${staticZone.height}%">${escapeHtml(staticZone.label)}</div>`;
  }
  for (const facility of allFacilities) {
    if (facility.floor_level !== mapLevel) continue;
    mapHtml += `
      <button type="button" class="floor-map-zone ${getMapZoneClass(facility)}" data-answer="${facility.id}" aria-pressed="${facility.id === selectedMapFacilityId}"
              aria-label="${escapeHtml(facility.facility_name)}, ${escapeHtml(FACILITY_TYPE_LABELS[facility.facility_type])}"
              style="left:${facility.map_position_left}%;top:${facility.map_position_top}%;width:${facility.map_width}%;height:${facility.map_height}%">
        <span>${escapeHtml(facility.facility_name)}</span><small>${escapeHtml(facility.facility_location || '')}</small>
      </button>`;
  }
  floorMapElement.innerHTML = mapHtml;
  document.querySelectorAll('#map-level-selector [data-map-level]').forEach((levelButton) => {
    levelButton.setAttribute('aria-selected', String(Number(levelButton.dataset.mapLevel) === mapLevel));
  });
}

async function displayRoomTypeTimeslots(selectedFacility) {
  const scheduleRows = await retrieveRoomTimeslots(todayDateString);
  const sameTypeFacilities = filterFacilitiesByRoomType(allFacilities, selectedFacility.facility_type);
  mapRoomTimeslotsElement.innerHTML = `
    <div class="card-header"><h3 style="margin:0">${escapeHtml(selectedFacility.facility_name)}</h3>${selectedFacility.facility_code ? `<span class="chip">${escapeHtml(selectedFacility.facility_code)}</span>` : ''}</div>
    <dl class="detail-list" style="margin-bottom:1rem">
      <dt>Type</dt><dd>${escapeHtml(FACILITY_TYPE_LABELS[selectedFacility.facility_type])}</dd>
      <dt>Location</dt><dd>Level ${selectedFacility.floor_level}${selectedFacility.facility_location ? ` · ${escapeHtml(selectedFacility.facility_location)}` : ''}</dd>
      <dt>Capacity</dt><dd>${selectedFacility.capacity} people</dd>
      <dt>Equipment</dt><dd>${escapeHtml(selectedFacility.amenities || '—')}</dd>
    </dl>
    ${selectedFacility.maintenance_notice ? `<div class="notice is-warning" style="margin-bottom:1rem">${icon('wrench')}<p>${escapeHtml(selectedFacility.maintenance_notice)}</p></div>` : ''}
    <p class="form-label">Today's ${escapeHtml(FACILITY_TYPE_LABELS[selectedFacility.facility_type].toLowerCase())} timeslots</p>
    ${selectedFacility.is_bookable
      ? `<div class="table-wrapper">${renderTimeslotTable(buildTimeslotRows(sameTypeFacilities, scheduleRows, todayDateString, libraryPolicies), selectedFacility.id)}</div>`
      : '<p class="text-muted">This area is open for walk-in use — no booking needed.</p>'}`;
  refreshIcons();
}

async function openDigitalMapFlow(mapLevel) {
  mapRunNumber += 1;
  const thisRunNumber = mapRunNumber;

  // Retrieve Map and Facilities Location
  allFacilities = await retrieveFacilities();

  // Decision: Map Level 1? → Map Level 2? → otherwise Level 3
  if (mapLevel === 1) {
    displayMapLevel(1);
  } else if (mapLevel === 2) {
    displayMapLevel(2);
  } else {
    displayMapLevel(3);
  }

  // Decision: Facility Selected? (No → End: the user leaves or picks another level, which starts a new run)
  const selectedFacilityId = await waitForAnswerButton(floorMapElement);
  if (thisRunNumber !== mapRunNumber) return;

  // Yes → Display Room Type Timeslots → End
  selectedMapFacilityId = selectedFacilityId;
  const selectedFacility = allFacilities.find((facility) => facility.id === selectedFacilityId);
  await displayRoomTypeTimeslots(selectedFacility);
  if (window.innerWidth < 1024) mapRoomTimeslotsElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
  openDigitalMapFlow(selectedMapLevel); // ready for the next selection on the same level
}

document.getElementById('map-level-selector').addEventListener('click', (event) => {
  const levelButton = event.target.closest('[data-map-level]');
  if (!levelButton) return;
  selectedMapLevel = Number(levelButton.dataset.mapLevel);
  if (!MAP_LEVELS.includes(selectedMapLevel)) selectedMapLevel = 1;
  openDigitalMapFlow(selectedMapLevel);
});

/* =====================================================================
   My bookings (students) — list for flowcharts 5.3 and 5.4
   ===================================================================== */
let myUpcomingBookings = [];

async function loadMyBookings() {
  if (isStaffUser) return;
  const myBookingsList = document.getElementById('my-bookings-list');
  let ownBookings;
  try {
    ownBookings = await retrieveOwnBookings(userProfile.id);
  } catch (loadError) {
    myBookingsList.innerHTML = `<li>${renderEmptyState({ iconName: 'circle-alert', title: 'Could not load bookings', message: getErrorMessage(loadError) })}</li>`;
    return refreshIcons();
  }
  myUpcomingBookings = ownBookings.upcomingBookings;
  document.getElementById('upcoming-bookings-count').textContent = myUpcomingBookings.length;

  if (myUpcomingBookings.length === 0) {
    myBookingsList.innerHTML = `<li>${renderEmptyState({ iconName: 'calendar', title: 'No upcoming bookings' })}</li>`;
  } else {
    myBookingsList.innerHTML = myUpcomingBookings.map((booking) => {
      const hasStarted = new Date(booking.booking_start) <= new Date();
      return `
      <li class="item-list-row">
        <span class="item-list-icon">${icon('door-open')}</span>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(booking.facilities.facility_name)}</p>
          <p class="item-list-meta">${formatDate(booking.booking_start)} · ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}${booking.booking_purpose ? ` · ${escapeHtml(booking.booking_purpose)}` : ''}</p>
        </div>
        ${hasStarted ? '<span class="status-badge is-success">In use now</span>' : `
        <div class="item-list-actions">
          <button class="button button-secondary button-small" data-edit-booking="${booking.id}">${icon('calendar-clock')} Edit date &amp; time</button>
          <button class="button button-ghost button-small" data-cancel-booking="${booking.id}">${icon('x')} Cancel</button>
        </div>`}
      </li>`;
    }).join('');
  }

  const cancelledList = document.getElementById('cancelled-bookings-list');
  cancelledList.innerHTML = ownBookings.cancelledBookings.length === 0
    ? '<li class="text-muted" style="padding:0.5rem 0">None in the last two weeks.</li>'
    : ownBookings.cancelledBookings.map((booking) => `
      <li class="item-list-row">
        <span class="item-list-icon">${icon('calendar-x')}</span>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(booking.facilities.facility_name)} · ${formatDate(booking.booking_start)} ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</p>
          <p class="item-list-meta">Cancelled by ${booking.cancelled_by === 'student' ? 'you' : booking.cancelled_by === 'maintenance' ? 'the library (maintenance)' : 'the library'}${booking.cancellation_reason ? ` — ${escapeHtml(booking.cancellation_reason)}` : ''}</p>
        </div>
      </li>`).join('');
  refreshIcons();
}

// Input: Select Booked Facility (5.3 Edit / 5.4 Cancel)
document.getElementById('my-bookings-list').addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-booking]');
  const cancelButton = event.target.closest('[data-cancel-booking]');
  if (editButton) editBookingDateAndTimeFlow(myUpcomingBookings.find((booking) => booking.id === editButton.dataset.editBooking));
  if (cancelButton) cancelRoomBookingFlow(myUpcomingBookings.find((booking) => booking.id === cancelButton.dataset.cancelBooking));
});

/* =====================================================================
   Flowchart 5.3 Student — Edit Bookings Date & Time
   Select Booked Facility → Edit Date & Time?  No → End
     Yes → Display Timeslots → Edit Date & Time → Confirm Changes?  No → End
       Yes → Update Selected Period to Facility & Study Room Timeslots → Display Change Success → End
   ===================================================================== */
async function editBookingDateAndTimeFlow(booking) {
  const bookingDateString = new Date(booking.booking_start).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  const currentStartHour = Number(formatTime(booking.booking_start).slice(0, 2));
  const currentDurationHours = Math.round((new Date(booking.booking_end) - new Date(booking.booking_start)) / 3600000);

  const { modalElement, closeModal } = openModal({
    title: 'Edit booking date & time',
    isWide: true,
    bodyHtml: `
      <p><strong>${escapeHtml(booking.facilities.facility_name)}</strong><br>
        Now: ${formatDate(booking.booking_start)} · ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</p>
      <div id="edit-decision-buttons" class="cluster">
        <p style="margin:0">Edit the date &amp; time of this booking?</p>
        <button type="button" class="button button-primary button-small" data-answer="yes">Yes, edit</button>
        <button type="button" class="button button-secondary button-small" data-answer="no">No</button>
      </div>
      <form id="edit-period-form" class="form-grid has-two-columns" hidden novalidate style="margin-top:1rem">
        <div class="form-field"><label class="form-label" for="edit-booking-date">Date</label>
          <input class="form-input" type="date" id="edit-booking-date" name="booking_date" value="${bookingDateString}" min="${todayDateString}" max="${getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD)}"></div>
        <div class="form-field"><label class="form-label" for="edit-booking-start">Start time</label>
          <select class="form-select" id="edit-booking-start" name="start_hour">
            ${getOpeningHours(libraryPolicies).map((hour) => `<option value="${hour}" ${hour === currentStartHour ? 'selected' : ''}>${formatHour(hour)}</option>`).join('')}
          </select></div>
        <div class="form-field"><label class="form-label" for="edit-booking-duration">Duration</label>
          <select class="form-select" id="edit-booking-duration" name="duration_hours">
            ${Array.from({ length: libraryPolicies.maximum_booking_hours_per_day }, (_, index) => `<option value="${index + 1}" ${index + 1 === currentDurationHours ? 'selected' : ''}>${index + 1} hour${index ? 's' : ''}</option>`).join('')}
          </select></div>
        <div class="spans-full" id="edit-timeslots"></div>
        <div class="spans-full" id="edit-booking-message" aria-live="assertive"></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="edit-period-form" id="save-period-button" hidden>Save new time</button>',
    onClose: () => editFormWaiter.cancel(),
  });
  const editForm = modalElement.querySelector('#edit-period-form');
  const editFormWaiter = createFormSubmissionWaiter(editForm);
  const editMessage = modalElement.querySelector('#edit-booking-message');

  // Decision: Edit Date & Time?
  const editAnswer = await waitForAnswerButton(modalElement.querySelector('#edit-decision-buttons'));
  if (editAnswer === 'no') {
    closeModal();
    return; // No → End
  }

  // Yes → Display Timeslots (this room, the chosen date; your current booking shows as "Your booking")
  modalElement.querySelector('#edit-decision-buttons').hidden = true;
  editForm.hidden = false;
  modalElement.querySelector('#save-period-button').hidden = false;
  async function displayEditTimeslots() {
    const dateString = modalElement.querySelector('#edit-booking-date').value;
    if (!dateString) return;
    const scheduleRows = await retrieveRoomTimeslots(dateString);
    const bookedFacility = allFacilities.find((facility) => facility.id === booking.facility_id);
    if (!bookedFacility) return;
    modalElement.querySelector('#edit-timeslots').innerHTML = `<div class="table-wrapper">${renderTimeslotTable(buildTimeslotRows([bookedFacility], scheduleRows, dateString, libraryPolicies))}</div>`;
  }
  modalElement.querySelector('#edit-booking-date').addEventListener('change', displayEditTimeslots);
  await displayEditTimeslots();

  while (true) {
    // Input: Edit Date & Time
    const newPeriod = await editFormWaiter.nextSubmission();
    if (newPeriod === null) return;
    const newStartHour = Number(newPeriod.start_hour);
    const newDurationHours = Number(newPeriod.duration_hours);

    // Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Move your ${booking.facilities.facility_name} booking to ${formatDate(newPeriod.booking_date)}, ${formatHour(newStartHour)}–${formatHour(newStartHour + newDurationHours)}?`,
      confirmLabel: 'Yes, change it',
    });
    if (!isChangeConfirmed) {
      closeModal();
      return; // No → End
    }

    const saveButton = modalElement.querySelector('#save-period-button');
    setButtonLoading(saveButton, true, 'Saving…');
    try {
      // Yes → Update Selected Period to Facility & Study Room Timeslots
      await updateBookingPeriod(booking.id, newPeriod.booking_date, newStartHour, newDurationHours);
    } catch (updateError) {
      // The database refused (e.g. the new time is taken) — show why and let the student pick again
      setButtonLoading(saveButton, false);
      showMessage(editMessage, getErrorMessage(updateError));
      await displayEditTimeslots();
      continue;
    }

    // Output: Display Change Success → End
    closeModal();
    showToast(`Booking changed: ${booking.facilities.facility_name}, ${formatDate(newPeriod.booking_date)} ${formatHour(newStartHour)}–${formatHour(newStartHour + newDurationHours)}.`);
    loadMyBookings();
    return;
  }
}

/* =====================================================================
   Flowchart 5.4 Student — Cancel Room Bookings
   Select Booked Facility → Write reason of deletion → Confirm Cancel?
     No  → End
     Yes → Delete Selected Booking → Display Booking Cancelled → End
   ===================================================================== */
async function cancelRoomBookingFlow(booking) {
  const { modalElement, closeModal } = openModal({
    title: 'Cancel room booking',
    bodyHtml: `
      <p><strong>${escapeHtml(booking.facilities.facility_name)}</strong> · ${formatDate(booking.booking_start)} ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</p>
      <form id="cancel-booking-form" class="form-field" novalidate>
        <label class="form-label" for="cancel-reason-input">Reason for cancelling</label>
        <textarea class="form-textarea" id="cancel-reason-input" name="cancellation_reason" maxlength="300" placeholder="e.g. Our group meeting was moved"></textarea>
        <span class="form-error" data-error-for="cancellation_reason" hidden></span>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Keep booking</button><button class="button button-danger" type="submit" form="cancel-booking-form" id="cancel-booking-button">Cancel booking</button>',
    onClose: () => reasonFormWaiter.cancel(),
  });
  const reasonForm = modalElement.querySelector('#cancel-booking-form');
  const reasonFormWaiter = createFormSubmissionWaiter(reasonForm);

  while (true) {
    // Input: Write reason of deletion
    const reasonValues = await reasonFormWaiter.nextSubmission();
    if (reasonValues === null) return;
    const reasonError = validateReason(reasonValues.cancellation_reason);
    showFieldErrors(reasonForm, { cancellation_reason: reasonError });
    if (reasonError) continue;

    // Decision: Confirm Cancel?
    const isCancelConfirmed = await confirmAction({
      title: 'Confirm cancel?',
      message: 'The time slot will be released for other students.',
      confirmLabel: 'Yes, cancel it', isDanger: true,
    });
    if (!isCancelConfirmed) {
      closeModal();
      return; // No → End
    }

    try {
      // Yes → Delete Selected Booking
      await cancelRoomBooking(booking.id, reasonValues.cancellation_reason);
    } catch (cancelError) {
      showFieldErrors(reasonForm, { cancellation_reason: getErrorMessage(cancelError) });
      continue;
    }
    // Output: Display Booking Cancelled → End
    closeModal();
    showToast('Booking cancelled.', 'information');
    loadMyBookings();
    return;
  }
}

/* ================= Start ================= */
allFacilities = await retrieveFacilities();
if (!isStaffUser) {
  keepRoomBookingFlowRunning();
  loadMyBookings();
}
viewRoomAvailabilityFlow();
openDigitalMapFlow(selectedMapLevel);

// Real-time: rooms and the student's own bookings; other people's bookings are re-read every 60 seconds
async function refreshAfterChange() {
  allFacilities = await retrieveFacilities();
  if (!availabilityForm.querySelector('#search-availability-button').disabled) {
    await displayAvailabilityTimeslots(document.getElementById('availability-heading').textContent);
  }
  if (!isStaffUser) {
    await showSelectedRoomTimeslots();
    await loadMyBookings();
  }
}
subscribeToTableChanges({
  channelName: 'facility-booking',
  tableNames: ['facilities', 'facility_bookings', 'facility_maintenance_periods'],
  onChange: refreshAfterChange,
  fallbackIntervalMilliseconds: 60000,
});

// History tab (Module 5): room bookings that are over or cancelled
startHistoryTab({ loadHistoryItems: () => loadRoomBookingHistory({ userId: userProfile.id }), realtimeTables: ['facility_bookings'] });
```

## `pages/shared/facility-map.html`

Room Booking page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: Facility & Study Room Booking | layout: application | script: shared/facility-map-page.js -->
<div class="page-header">
  <div>
    <h2>Facility &amp; study room booking</h2>
    <p id="booking-rules-text">Book a study room, check room availability or find a room on the digital map.</p>
  </div>
  <a class="button button-secondary" href="../staff/facility-management.html" id="manage-facilities-link" hidden><i data-lucide="settings"></i> Facility Management</a>
</div>

<div class="tab-list" role="tablist" aria-label="Facility sections" id="facility-page-tabs">
  <button class="tab-button" role="tab" id="book-room-tab" aria-controls="book-room-panel" aria-selected="true" data-tab-key="book">Book a room</button>
  <button class="tab-button" role="tab" id="availability-tab" aria-controls="availability-panel" aria-selected="false" tabindex="-1" data-tab-key="availability">Room availability</button>
  <button class="tab-button" role="tab" id="digital-map-tab" aria-controls="digital-map-panel" aria-selected="false" tabindex="-1" data-tab-key="map">Digital map</button>
  <button class="tab-button" role="tab" id="my-bookings-tab" aria-controls="my-bookings-panel" aria-selected="false" tabindex="-1" data-tab-key="my-bookings">My bookings <span class="chip" id="upcoming-bookings-count">0</span></button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<!-- 5.1 Student: Create Facilities & Study Room Booking -->
<section id="book-room-panel" role="tabpanel" aria-labelledby="book-room-tab" class="card">
  <form id="room-booking-form" class="form-grid has-two-columns" novalidate>
    <div class="form-field"><label class="form-label" for="booking-room-select">Room</label>
      <select class="form-select" id="booking-room-select" name="facility_id"></select>
      <span class="form-error" data-error-for="facility_id" hidden></span></div>
    <div class="form-field"><label class="form-label" for="booking-date-input">Date</label>
      <input class="form-input" type="date" id="booking-date-input" name="booking_date">
      <span class="form-error" data-error-for="booking_date" hidden></span></div>
    <div class="form-field"><label class="form-label" for="booking-start-select">Start time</label>
      <select class="form-select" id="booking-start-select" name="start_hour"></select>
      <span class="form-error" data-error-for="start_hour" hidden></span></div>
    <div class="form-field"><label class="form-label" for="booking-duration-select">Duration</label>
      <select class="form-select" id="booking-duration-select" name="duration_hours"></select></div>
    <div class="form-field spans-full"><label class="form-label" for="booking-purpose-input">Purpose (optional)</label>
      <input class="form-input" id="booking-purpose-input" name="booking_purpose" placeholder="e.g. Group assignment" maxlength="120"></div>
    <div class="spans-full" id="selected-room-timeslots" aria-live="polite"></div>
    <div class="spans-full" id="room-booking-message" aria-live="assertive"></div>
    <div class="form-actions spans-full"><button class="button button-primary" type="submit" id="book-room-button"><i data-lucide="calendar-check"></i> Book room</button></div>
  </form>
</section>

<!-- 5.2 Staff/Student: View Room Availability & Bookings -->
<section id="availability-panel" role="tabpanel" aria-labelledby="availability-tab" class="card" hidden>
  <form id="availability-search-form" class="filter-bar" novalidate>
    <div class="form-field"><label class="form-label" for="availability-date-input">Date</label>
      <input class="form-input" type="date" id="availability-date-input" name="search_date"></div>
    <div class="form-field"><label class="form-label" for="availability-room-type-select">Room type</label>
      <select class="form-select" id="availability-room-type-select" name="room_type"></select></div>
    <button class="button button-primary" type="submit" id="search-availability-button"><i data-lucide="search"></i> Search</button>
    <button class="button button-ghost" type="button" id="end-searching-button">End searching</button>
  </form>
  <p class="form-help" id="availability-heading" aria-live="polite"></p>
  <div class="table-wrapper" id="availability-container"></div>
  <div class="map-legend" aria-hidden="true">
    <span><i class="legend-available"></i> Free</span><span><i class="legend-unavailable"></i> Booked</span>
    <span><i class="legend-mine"></i> Your booking</span><span><i class="legend-maintenance"></i> Maintenance</span><span><i class="legend-past"></i> Passed</span>
  </div>
</section>

<!-- 5.5 Staff/Student: Digital Map -->
<section id="digital-map-panel" role="tabpanel" aria-labelledby="digital-map-tab" hidden>
  <div class="grid-sidebar-layout">
    <section class="card" aria-labelledby="floor-map-heading">
      <div class="card-header">
        <h3 id="floor-map-heading">Library map</h3>
        <div class="segmented-control" role="tablist" aria-label="Choose map level" id="map-level-selector">
          <button type="button" role="tab" data-map-level="1" aria-selected="true">Level 1</button>
          <button type="button" role="tab" data-map-level="2" aria-selected="false">Level 2</button>
          <button type="button" role="tab" data-map-level="3" aria-selected="false">Level 3</button>
        </div>
      </div>
      <div class="floor-map" id="floor-map" role="group" aria-label="Library map"></div>
      <div class="map-legend" aria-hidden="true">
        <span><i class="legend-available"></i> Bookable</span><span><i class="legend-unavailable"></i> Maintenance / closed</span><span><i class="legend-not-bookable"></i> Walk-in only</span>
      </div>
    </section>
    <section class="card" id="map-room-timeslots" aria-live="polite">
      <div class="empty-state"><div class="empty-state-icon"><i data-lucide="mouse-pointer-click"></i></div><h3>Select a facility</h3><p>Tap a room on the map to see today's timeslots for that room type.</p></div>
    </section>
  </div>
</section>

<!-- 5.3 / 5.4 Student: Edit booking date & time, Cancel booking -->
<section id="my-bookings-panel" role="tabpanel" aria-labelledby="my-bookings-tab" class="card" hidden>
  <h3>Upcoming bookings</h3>
  <ul class="item-list" id="my-bookings-list"></ul>
  <h3 style="margin-top:1.25rem">Recently cancelled</h3>
  <ul class="item-list" id="cancelled-bookings-list"></ul>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Room bookings you have used, and bookings that were cancelled (by you, by staff or for maintenance).</p>
    <div id="module-history-container"></div>
  </div>
</section>
```

## `js/pages/staff/facility-management-page.js`

5.1, 5.3, 5.4 Staff: add room, maintenance notice, delete booking.

```javascript
/**
 * MODULE 5 (Staff) — Facility Management
 *   5.1 Staff  Add New Facilities & Study Room
 *   5.3 Staff  Maintenance Notice for Students
 *   5.4 Staff  Delete Room Bookings
 * 5.2 and 5.5 (availability and digital map) are on the shared Facility & Study Room Booking page.
 * Also kept: editing a room's status, bookable setting and map position (not in the flowcharts).
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FACILITY_TYPE_LABELS, MAINTENANCE_ISSUE_LABELS, MAP_LEVELS, MAXIMUM_BOOKING_DAYS_AHEAD, checkRoomNameAndLocation, createMaintenanceNotice,
  createNewRoom, deleteRoomBooking, getOpeningHours, retrieveBookingsForDate, retrieveFacilities, retrieveUpcomingMaintenancePeriods,
  validateReason, validateRoomDetails,
} from '../../modules/module-5-facilities-and-room-booking.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, fetchLibraryPolicies, formatDate, formatStatusLabel, formatTime,
  getErrorMessage, getFormValues, getLibraryTodayDateString, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState,
  setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadRoomBookingHistory } from '../../core/history-sources.js';

// Start → Staff Opens Facility & Study Room Booking
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'facility-management', pageTitle: 'Facility Management' });
const libraryPolicies = await fetchLibraryPolicies();
const { selectTab } = setupTabs(document.getElementById('facility-tabs'));
if (window.location.hash === '#maintenance') selectTab(document.getElementById('maintenance-tab'));
if (window.location.hash === '#rooms') selectTab(document.getElementById('rooms-tab'));

let allFacilities = [];
let loadedBookings = [];

function formatHour(hour) {
  return `${String(hour).padStart(2, '0')}:00`;
}

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function showMessage(containerElement, message, variant = 'is-danger') {
  containerElement.innerHTML = message
    ? `<div class="notice ${variant}" style="margin:0.75rem 0">${icon(variant === 'is-success' ? 'circle-check' : 'circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

/* ================= Rooms list (shared by the tabs) ================= */
async function loadFacilities() {
  allFacilities = await retrieveFacilities();
  document.getElementById('bookings-facility-filter').innerHTML = '<option value="">All rooms</option>'
    + allFacilities.filter((facility) => facility.is_bookable).map((facility) => `<option value="${facility.id}">${escapeHtml(facility.facility_name)}</option>`).join('');
  const maintenanceFacilitySelect = document.getElementById('maintenance-facility-select');
  const chosenFacilityId = maintenanceFacilitySelect.value;
  maintenanceFacilitySelect.innerHTML = '<option value="">Choose a facility…</option>'
    + allFacilities.map((facility) => `<option value="${facility.id}">${escapeHtml(facility.facility_name)} · Level ${facility.floor_level}</option>`).join('');
  maintenanceFacilitySelect.value = chosenFacilityId;
  renderFacilities();
}

function renderFacilities() {
  document.getElementById('rooms-container').innerHTML = allFacilities.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Library rooms and zones</caption>
      <thead><tr><th>Room</th><th>Type</th><th>Location</th><th>Capacity</th><th>Booking</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${allFacilities.map((facility) => `
        <tr>
          <td data-label="Room"><span class="table-primary-text">${escapeHtml(facility.facility_name)}</span> <span class="chip">${escapeHtml(facility.facility_code || '—')}</span><br><small>${escapeHtml(facility.amenities || '')}</small></td>
          <td data-label="Type">${escapeHtml(FACILITY_TYPE_LABELS[facility.facility_type])}</td>
          <td data-label="Location">Level ${facility.floor_level}${facility.facility_location ? ` · ${escapeHtml(facility.facility_location)}` : ''}</td>
          <td data-label="Capacity">${facility.capacity}</td>
          <td data-label="Booking">${facility.is_bookable ? 'Bookable' : 'Walk-in'}</td>
          <td data-label="Status">${createStatusBadge(facility.facility_status)}</td>
          <td class="table-actions"><button class="button button-secondary button-small" data-edit-facility="${facility.id}">${icon('pencil')} Edit</button></td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'door-open', title: 'No rooms yet' });
  refreshIcons();
}

/* =====================================================================
   Flowchart 5.1 Staff — Add New Facilities & Study Room
   Enter new Room Name, Capacity, Equipment and Location → All Details Valid?
     No  → Display Validation Error → back to Enter details
     Yes → Check Facilities & Study Room Database → Is Room Name and Location new and unused?
       No  → Display Room Duplication Error → back to Enter details
       Yes → Create New Room → Update New Room Facility ID → Update New Room to Facility & Study Room Database
             → Display New Room Created → End
   ===================================================================== */
async function addNewRoomFlow() {
  const { modalElement, closeModal } = openModal({
    title: 'Add new facility & study room',
    isWide: true,
    bodyHtml: `
      <div class="modal-message" aria-live="assertive"></div>
      <form id="new-room-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field"><label class="form-label" for="room-name-input">Room name</label>
          <input class="form-input" id="room-name-input" name="facility_name" maxlength="80" placeholder="Study Room 8">
          <span class="form-error" data-error-for="facility_name" hidden></span></div>
        <div class="form-field"><label class="form-label" for="room-type-select">Room type</label>
          <select class="form-select" id="room-type-select" name="facility_type">
            ${Object.entries(FACILITY_TYPE_LABELS).map(([facilityType, label]) => `<option value="${facilityType}">${label}</option>`).join('')}
          </select><span class="form-error" data-error-for="facility_type" hidden></span></div>
        <div class="form-field"><label class="form-label" for="room-capacity-input">Capacity</label>
          <input class="form-input" id="room-capacity-input" name="capacity" type="number" min="1" max="200" value="4">
          <span class="form-error" data-error-for="capacity" hidden></span></div>
        <div class="form-field"><label class="form-label" for="room-level-select">Location: level</label>
          <select class="form-select" id="room-level-select" name="floor_level">${MAP_LEVELS.map((mapLevel) => `<option value="${mapLevel}">Level ${mapLevel}</option>`).join('')}</select>
          <span class="form-error" data-error-for="floor_level" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="room-location-input">Location on the level</label>
          <input class="form-input" id="room-location-input" name="facility_location" maxlength="80" placeholder="e.g. South-east corner, next to the lifts">
          <span class="form-error" data-error-for="facility_location" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="room-equipment-input">Equipment</label>
          <input class="form-input" id="room-equipment-input" name="amenities" maxlength="200" placeholder="Whiteboard, TV screen, Power sockets">
          <span class="form-error" data-error-for="amenities" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="new-room-form" id="create-room-button">Create room</button>',
    onClose: () => roomFormWaiter.cancel(),
  });
  const roomForm = modalElement.querySelector('#new-room-form');
  const roomFormWaiter = createFormSubmissionWaiter(roomForm);
  const modalMessage = modalElement.querySelector('.modal-message');

  // Both "No" arrows return to this loop
  while (true) {
    // Input: Enter new Room Name, Capacity, Equipment and Location
    const roomDetails = await roomFormWaiter.nextSubmission();
    if (roomDetails === null) return;

    // Decision: All Details Valid?
    const validationErrors = validateRoomDetails(roomDetails);
    showFieldErrors(roomForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Enter details
      showMessage(modalMessage, 'Please fix the highlighted details.');
      continue;
    }

    const createButton = modalElement.querySelector('#create-room-button');
    setButtonLoading(createButton, true, 'Checking…');
    try {
      // Yes → Check Facilities & Study Room Database
      const nameAndLocation = await checkRoomNameAndLocation(roomDetails);

      // Decision: Is Room Name and Location new and unused?
      if (nameAndLocation.isNameUsed || nameAndLocation.isLocationUsed) {
        // No → Display Room Duplication Error → back to Enter details
        setButtonLoading(createButton, false);
        const duplicationErrors = {};
        if (nameAndLocation.isNameUsed) duplicationErrors.facility_name = 'A room with this name already exists.';
        if (nameAndLocation.isLocationUsed) duplicationErrors.facility_location = `Level ${roomDetails.floor_level} already has a room at this location.`;
        showFieldErrors(roomForm, duplicationErrors);
        showMessage(modalMessage, 'Room duplication error: the room name or location is already used.');
        continue;
      }

      // Yes → Create New Room → Update New Room Facility ID → Update New Room to Facility & Study Room Database
      const newRoom = await createNewRoom(roomDetails);

      // Output: Display New Room Created → End
      closeModal();
      showToast(`New room created: ${roomDetails.facility_name} (ID ${newRoom.facility_code}). You can adjust its spot on the map with Edit.`);
      await loadFacilities();
      selectTab(document.getElementById('rooms-tab'));
      return;
    } catch (createError) {
      setButtonLoading(createButton, false);
      showMessage(modalMessage, getErrorMessage(createError));
    }
  }
}
document.getElementById('add-room-button').addEventListener('click', addNewRoomFlow);

/* ================= Edit a room (kept from earlier versions; not in the flowcharts) ================= */
function openEditRoomModal(facility) {
  const fieldValue = (fieldName) => escapeHtml(facility[fieldName] ?? '');
  const { modalElement, closeModal } = openModal({
    title: `Edit ${facility.facility_name}`,
    isWide: true,
    bodyHtml: `
      <form id="edit-room-form" class="form-grid has-two-columns">
        <div class="form-field"><label class="form-label" for="edit-room-capacity">Capacity</label><input class="form-input" id="edit-room-capacity" name="capacity" type="number" min="1" max="200" value="${fieldValue('capacity')}"></div>
        <div class="form-field"><label class="form-label" for="edit-room-status">Status</label>
          <select class="form-select" id="edit-room-status" name="facility_status">${['available', 'maintenance', 'closed'].map((facilityStatus) => `<option value="${facilityStatus}" ${facility.facility_status === facilityStatus ? 'selected' : ''}>${formatStatusLabel(facilityStatus)}</option>`).join('')}</select></div>
        <div class="form-field spans-full"><label class="form-label" for="edit-room-equipment">Equipment</label><input class="form-input" id="edit-room-equipment" name="amenities" value="${fieldValue('amenities')}"></div>
        <div class="form-field"><label class="form-label" for="edit-room-bookable">Online booking</label>
          <select class="form-select" id="edit-room-bookable" name="is_bookable"><option value="true" ${facility.is_bookable ? 'selected' : ''}>Bookable</option><option value="false" ${facility.is_bookable ? '' : 'selected'}>Walk-in only</option></select></div>
        <div class="form-field"><label class="form-label" for="edit-room-notice">Notice on the map</label><input class="form-input" id="edit-room-notice" name="maintenance_notice" value="${fieldValue('maintenance_notice')}" placeholder="Shown to students"></div>
        <fieldset class="spans-full form-field" style="border:1px solid var(--color-border);border-radius:8px;padding:0.75rem">
          <legend class="form-label">Position on the digital map (% of the map)</legend>
          <div class="form-grid has-two-columns">
            ${[['map_position_left', 'Left'], ['map_position_top', 'Top'], ['map_width', 'Width'], ['map_height', 'Height']].map(([fieldName, label]) => `
              <div class="form-field"><label class="form-label" for="edit-room-${fieldName}">${label}</label><input class="form-input" id="edit-room-${fieldName}" name="${fieldName}" type="number" min="0" max="100" step="0.5" value="${fieldValue(fieldName)}"></div>`).join('')}
          </div>
        </fieldset>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Cancel</button><button class="button button-primary" id="save-room-button">Save</button>',
  });
  modalElement.querySelector('#save-room-button').addEventListener('click', async (event) => {
    const formValues = getFormValues(modalElement.querySelector('#edit-room-form'));
    const capacity = Number(formValues.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) return showToast('Capacity must be a whole number from 1 to 200.', 'error');
    setButtonLoading(event.currentTarget, true, 'Saving…');
    const { error } = await supabaseClient.from('facilities').update({
      capacity, facility_status: formValues.facility_status, amenities: formValues.amenities || null,
      is_bookable: formValues.is_bookable === 'true', maintenance_notice: formValues.maintenance_notice || null,
      map_position_left: Number(formValues.map_position_left), map_position_top: Number(formValues.map_position_top),
      map_width: Number(formValues.map_width), map_height: Number(formValues.map_height),
    }).eq('id', facility.id);
    if (error) { setButtonLoading(event.currentTarget, false); return showToast(getErrorMessage(error), 'error'); }
    closeModal();
    showToast('Room saved.');
    loadFacilities();
  });
}
document.getElementById('rooms-container').addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-facility]');
  if (editButton) openEditRoomModal(allFacilities.find((facility) => facility.id === editButton.dataset.editFacility));
});

/* ================= Room bookings list (Select Delete Room Bookings → Select a booking) ================= */
const bookingsDateInput = document.getElementById('bookings-date-input');
bookingsDateInput.value = getLibraryTodayDateString();

async function loadBookings() {
  const bookingsContainer = document.getElementById('bookings-container');
  bookingsContainer.innerHTML = renderLoadingState();
  try {
    loadedBookings = await retrieveBookingsForDate(bookingsDateInput.value,
      document.getElementById('bookings-facility-filter').value, document.getElementById('bookings-status-filter').value);
  } catch (loadError) {
    bookingsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load bookings', message: getErrorMessage(loadError) });
    return refreshIcons();
  }
  bookingsContainer.innerHTML = loadedBookings.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Room bookings</caption>
      <thead><tr><th>Time</th><th>Room</th><th>Booked by</th><th>Purpose</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${loadedBookings.map((booking) => `
        <tr>
          <td data-label="Time"><strong>${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</strong></td>
          <td data-label="Room">${escapeHtml(booking.facilities.facility_name)}</td>
          <td data-label="Booked by">${escapeHtml(booking.profiles.full_name)}<br><small>${escapeHtml(booking.profiles.library_identifier)}</small></td>
          <td data-label="Purpose">${escapeHtml(booking.booking_purpose || '—')}${booking.cancellation_reason ? `<br><small>Reason: ${escapeHtml(booking.cancellation_reason)}</small>` : ''}</td>
          <td data-label="Status">${createStatusBadge(booking.booking_status)}</td>
          <td class="table-actions">${booking.booking_status === 'confirmed'
            ? `<button class="button button-ghost button-small" data-delete-booking="${booking.id}">${icon('trash-2')} Delete</button>` : ''}</td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'calendar', title: 'No bookings for this day' });
  refreshIcons();
}

// Input: Select a booking
document.getElementById('bookings-container').addEventListener('click', (event) => {
  const deleteButton = event.target.closest('[data-delete-booking]');
  if (deleteButton) deleteRoomBookingFlow(loadedBookings.find((booking) => booking.id === deleteButton.dataset.deleteBooking));
});

/* =====================================================================
   Flowchart 5.4 Staff — Delete Room Bookings
   Select a booking → Write reason of deletion → Confirm Delete?
     No  → End
     Yes → Delete Selected Booking → Inform Students with Selected Booking → Display Booking Deleted → End
   ===================================================================== */
async function deleteRoomBookingFlow(booking) {
  const { modalElement, closeModal } = openModal({
    title: 'Delete room booking',
    bodyHtml: `
      <p><strong>${escapeHtml(booking.facilities.facility_name)}</strong> · ${formatDate(booking.booking_start)} ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}<br>
        Booked by ${escapeHtml(booking.profiles.full_name)} (${escapeHtml(booking.profiles.library_identifier)})</p>
      <form id="delete-booking-form" class="form-field" novalidate>
        <label class="form-label" for="delete-reason-input">Reason for deleting (the student will see this)</label>
        <textarea class="form-textarea" id="delete-reason-input" name="deletion_reason" maxlength="300" placeholder="e.g. The room is needed for an exam"></textarea>
        <span class="form-error" data-error-for="deletion_reason" hidden></span>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-danger" type="submit" form="delete-booking-form">Delete booking</button>',
    onClose: () => reasonFormWaiter.cancel(),
  });
  const reasonForm = modalElement.querySelector('#delete-booking-form');
  const reasonFormWaiter = createFormSubmissionWaiter(reasonForm);

  while (true) {
    // Input: Write reason of deletion
    const reasonValues = await reasonFormWaiter.nextSubmission();
    if (reasonValues === null) return;
    const reasonError = validateReason(reasonValues.deletion_reason);
    showFieldErrors(reasonForm, { deletion_reason: reasonError });
    if (reasonError) continue;

    // Decision: Confirm Delete?
    const isDeleteConfirmed = await confirmAction({
      title: 'Confirm delete?',
      message: `Delete ${booking.profiles.full_name}'s booking? They will be informed with your reason.`,
      confirmLabel: 'Yes, delete it', isDanger: true,
    });
    if (!isDeleteConfirmed) {
      closeModal();
      return; // No → End
    }

    try {
      // Yes → Delete Selected Booking → Inform Students with Selected Booking
      await deleteRoomBooking(booking.id, reasonValues.deletion_reason);
    } catch (deleteError) {
      showFieldErrors(reasonForm, { deletion_reason: getErrorMessage(deleteError) });
      continue;
    }
    // Output: Display Booking Deleted → End
    closeModal();
    showToast(`Booking deleted. ${booking.profiles.full_name} has been informed.`, 'information');
    loadBookings();
    return;
  }
}

/* =====================================================================
   Flowchart 5.3 Staff — Maintenance Notice for Students
   Select Facility, Date, Time and Issues → Issues = Others?  Yes → Write other Issues
   → Check Facilities & Study Room Database → Did selected period bump any bookings?  Yes → Auto Inform students with bumped bookings
   → Update Selected Period to Facility & Study Room Timeslots → Display Successfully Noticed → End
   ===================================================================== */
const maintenanceForm = document.getElementById('maintenance-notice-form');
const maintenanceIssueSelect = document.getElementById('maintenance-issue-select');
const maintenanceMessage = document.getElementById('maintenance-message');
const maintenanceFormWaiter = createFormSubmissionWaiter(maintenanceForm);

document.getElementById('maintenance-date-input').value = getLibraryTodayDateString();
document.getElementById('maintenance-date-input').min = getLibraryTodayDateString();
document.getElementById('maintenance-date-input').max = getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD + 60);
for (const hour of getOpeningHours(libraryPolicies)) {
  document.getElementById('maintenance-start-select').innerHTML += `<option value="${hour}">${formatHour(hour)}</option>`;
  document.getElementById('maintenance-end-select').innerHTML += `<option value="${hour + 1}">${formatHour(hour + 1)}</option>`;
}
document.getElementById('maintenance-end-select').value = String(libraryPolicies.library_closing_hour);
maintenanceIssueSelect.innerHTML = '<option value="">Choose an issue…</option>'
  + Object.entries(MAINTENANCE_ISSUE_LABELS).map(([issueKey, label]) => `<option value="${issueKey}">${label}</option>`).join('');

// Decision: Issues = Others? Yes → show the box to write the other issue
maintenanceIssueSelect.addEventListener('change', () => {
  document.getElementById('other-issue-field').hidden = maintenanceIssueSelect.value !== 'others';
});

async function maintenanceNoticeFlow() {
  while (true) {
    // Input: Select Facility, Date, Time and Issues
    const noticeDetails = await maintenanceFormWaiter.nextSubmission();
    if (noticeDetails === null) return;
    const inputErrors = {};
    if (!noticeDetails.facility_id) inputErrors.facility_id = 'Choose a facility.';
    if (!noticeDetails.maintenance_date) inputErrors.maintenance_date = 'Choose a date.';
    if (Number(noticeDetails.end_hour) <= Number(noticeDetails.start_hour)) inputErrors.end_hour = 'The end time must be after the start time.';
    if (!noticeDetails.maintenance_issue) inputErrors.maintenance_issue = 'Choose an issue.';

    // Decision: Issues = Others? Yes → Write other Issues
    if (noticeDetails.maintenance_issue === 'others' && (noticeDetails.other_issue_details || '').length < 5) {
      inputErrors.other_issue_details = 'Describe the other issue (at least 5 characters).';
    }
    showFieldErrors(maintenanceForm, inputErrors);
    if (Object.keys(inputErrors).length > 0) continue;

    const sendButton = document.getElementById('send-notice-button');
    setButtonLoading(sendButton, true, 'Posting…');
    let noticeResult;
    try {
      // Check Facilities & Study Room Database → bumped bookings → inform students → Update Selected Period to Timeslots
      noticeResult = await createMaintenanceNotice(noticeDetails);
    } catch (noticeError) {
      setButtonLoading(sendButton, false);
      showMessage(maintenanceMessage, getErrorMessage(noticeError));
      continue;
    }
    setButtonLoading(sendButton, false);

    // Decision: Did selected period bump any bookings?
    const facilityName = allFacilities.find((facility) => facility.id === noticeDetails.facility_id).facility_name;
    let successMessage = `Successfully noticed: ${facilityName} is closed on ${formatDate(noticeDetails.maintenance_date)}, ${formatHour(Number(noticeDetails.start_hour))}–${formatHour(Number(noticeDetails.end_hour))} (${noticeResult.issue_text}).`;
    if (noticeResult.bumped_booking_count > 0) {
      // Yes → Auto Inform students with bumped bookings (done in the database)
      successMessage += ` ${noticeResult.bumped_booking_count} booking(s) were cancelled and the students were informed.`;
    } else {
      successMessage += ' No bookings were affected.';
    }

    // Output: Display Successfully Noticed → End
    showMessage(maintenanceMessage, successMessage, 'is-success');
    showToast('Maintenance notice posted.');
    maintenanceForm.reset();
    document.getElementById('maintenance-date-input').value = getLibraryTodayDateString();
    document.getElementById('maintenance-end-select').value = String(libraryPolicies.library_closing_hour);
    document.getElementById('other-issue-field').hidden = true;
    loadMaintenancePeriods();
    loadBookings();
  }
}

async function loadMaintenancePeriods() {
  const maintenanceContainer = document.getElementById('maintenance-container');
  let maintenancePeriods = [];
  try {
    maintenancePeriods = await retrieveUpcomingMaintenancePeriods();
  } catch (loadError) {
    maintenanceContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(loadError) });
    return refreshIcons();
  }
  maintenanceContainer.innerHTML = maintenancePeriods.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Upcoming maintenance</caption>
      <thead><tr><th>Facility</th><th>When</th><th>Issue</th></tr></thead>
      <tbody>${maintenancePeriods.map((maintenancePeriod) => `
        <tr>
          <td data-label="Facility">${escapeHtml(maintenancePeriod.facilities.facility_name)}<br><small>Level ${maintenancePeriod.facilities.floor_level}</small></td>
          <td data-label="When">${formatDate(maintenancePeriod.maintenance_start)}<br><small>${formatTime(maintenancePeriod.maintenance_start)}–${formatTime(maintenancePeriod.maintenance_end)}</small></td>
          <td data-label="Issue">${escapeHtml(MAINTENANCE_ISSUE_LABELS[maintenancePeriod.maintenance_issue])}${maintenancePeriod.other_issue_details ? `: ${escapeHtml(maintenancePeriod.other_issue_details)}` : ''}</td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'wrench', title: 'No maintenance planned' });
  refreshIcons();
}

/* ================= Start ================= */
[bookingsDateInput, document.getElementById('bookings-facility-filter'), document.getElementById('bookings-status-filter')]
  .forEach((filterElement) => filterElement.addEventListener('change', loadBookings));

await loadFacilities();
loadBookings();
loadMaintenancePeriods();
maintenanceNoticeFlow();

// Real-time: re-fetch whenever rooms, bookings or maintenance periods change
subscribeToTableChanges({
  channelName: 'facility-management',
  tableNames: ['facilities', 'facility_bookings', 'facility_maintenance_periods'],
  onChange: async () => { await loadFacilities(); await loadBookings(); await loadMaintenancePeriods(); },
});

// History tab (Module 5): past and cancelled room bookings, finished maintenance
startHistoryTab({ loadHistoryItems: () => loadRoomBookingHistory({ isStaff: true }), realtimeTables: ['facility_bookings', 'facility_maintenance_periods'], showPerson: true });
```

## `pages/staff/facility-management.html`

Facility Management page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: Facility Management | layout: application | script: staff/facility-management-page.js -->
<div class="page-header">
  <div>
    <h2>Facility &amp; study room management</h2>
    <p>Delete room bookings, post maintenance notices for students and add new rooms.</p>
  </div>
  <div class="cluster">
    <a class="button button-secondary" href="../shared/facility-map.html"><i data-lucide="map"></i> Availability &amp; map</a>
    <button class="button button-primary" id="add-room-button"><i data-lucide="plus"></i> Add new room</button>
  </div>
</div>

<div class="tab-list" role="tablist" aria-label="Facility sections" id="facility-tabs">
  <button class="tab-button" role="tab" id="bookings-tab" aria-controls="bookings-panel" aria-selected="true" data-tab-key="bookings">Room bookings</button>
  <button class="tab-button" role="tab" id="maintenance-tab" aria-controls="maintenance-panel" aria-selected="false" tabindex="-1" data-tab-key="maintenance">Maintenance notices</button>
  <button class="tab-button" role="tab" id="rooms-tab" aria-controls="rooms-panel" aria-selected="false" tabindex="-1" data-tab-key="rooms">Rooms</button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<!-- 5.4 Staff: Delete Room Bookings -->
<section id="bookings-panel" role="tabpanel" aria-labelledby="bookings-tab" class="card">
  <div class="filter-bar">
    <div class="form-field"><label class="form-label" for="bookings-date-input">Date</label><input class="form-input" type="date" id="bookings-date-input"></div>
    <div class="form-field"><label class="form-label" for="bookings-facility-filter">Room</label><select class="form-select" id="bookings-facility-filter"><option value="">All rooms</option></select></div>
    <div class="form-field"><label class="form-label" for="bookings-status-filter">Status</label>
      <select class="form-select" id="bookings-status-filter"><option value="confirmed">Confirmed</option><option value="cancelled">Cancelled</option><option value="">All</option></select></div>
  </div>
  <div class="table-wrapper" id="bookings-container" aria-live="polite"></div>
</section>

<!-- 5.3 Staff: Maintenance Notice for Students -->
<section id="maintenance-panel" role="tabpanel" aria-labelledby="maintenance-tab" hidden>
  <div class="grid grid-two-columns">
    <section class="card">
      <h3>New maintenance notice</h3>
      <form id="maintenance-notice-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field spans-full"><label class="form-label" for="maintenance-facility-select">Facility</label>
          <select class="form-select" id="maintenance-facility-select" name="facility_id"></select>
          <span class="form-error" data-error-for="facility_id" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="maintenance-date-input">Date</label>
          <input class="form-input" type="date" id="maintenance-date-input" name="maintenance_date">
          <span class="form-error" data-error-for="maintenance_date" hidden></span></div>
        <div class="form-field"><label class="form-label" for="maintenance-start-select">From</label><select class="form-select" id="maintenance-start-select" name="start_hour"></select></div>
        <div class="form-field"><label class="form-label" for="maintenance-end-select">Until</label><select class="form-select" id="maintenance-end-select" name="end_hour"></select>
          <span class="form-error" data-error-for="end_hour" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="maintenance-issue-select">Issue</label>
          <select class="form-select" id="maintenance-issue-select" name="maintenance_issue"></select>
          <span class="form-error" data-error-for="maintenance_issue" hidden></span></div>
        <div class="form-field spans-full" id="other-issue-field" hidden><label class="form-label" for="other-issue-input">Other issue</label>
          <textarea class="form-textarea" id="other-issue-input" name="other_issue_details" maxlength="300" placeholder="Describe the issue"></textarea>
          <span class="form-error" data-error-for="other_issue_details" hidden></span></div>
        <div class="spans-full" id="maintenance-message" aria-live="assertive"></div>
        <div class="form-actions spans-full"><button class="button button-primary" type="submit" id="send-notice-button"><i data-lucide="megaphone"></i> Post notice</button></div>
      </form>
    </section>
    <section class="card">
      <h3>Upcoming maintenance</h3>
      <div class="table-wrapper" id="maintenance-container" aria-live="polite"></div>
    </section>
  </div>
</section>

<!-- 5.1 Staff: Add New Facilities & Study Room (list of rooms) -->
<section id="rooms-panel" role="tabpanel" aria-labelledby="rooms-tab" class="card" hidden>
  <div class="table-wrapper" id="rooms-container" aria-live="polite"></div>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Room bookings that are over or cancelled, and maintenance notices that have finished.</p>
    <div id="module-history-container"></div>
  </div>
</section>
```

## `js/modules/module-6-events-and-workshops.js`

Module 6 logic and validation.

```javascript
/**
 * =====================================================================
 * MODULE 6 — Events & Workshops
 * Data and validation for flowcharts 6.1 – 6.4 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   6.1 Student Register for Event         → retrieveUpcomingEvents, isEventCapacityStillAvailable, registerForEvent
 *   6.1 Staff   Host Event                 → validateEventDetails, createNewEvent
 *   6.2 Student View Event Details         → retrieveEventsAndMyRegistrations, findSearchedEvents
 *   6.2 Staff   View Events & Registrations→ retrieveEventsAndRegistrationCounts, findSearchedEvents, retrieveEventRegistrationRecords
 *   6.3 Student Event Feedback             → retrieveFeedbackEvents, validateFeedback, sendFeedbackToStaff
 *   6.3 Staff   Edit Event Details         → validateEventDetails, updateEventDetails
 *   6.4 Student Cancel Registrations       → retrieveCancellableRegistrations, cancelSelectedRegistrations
 *   6.4 Staff   Cancel Event               → cancelSelectedEvent
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { fromLibraryDateTimeInputValue } from '../core/user-interface-helpers.js';

export const EVENT_CATEGORY_LABELS = {
  workshop: 'Workshop', talk: 'Talk', book_club: 'Book club', exhibition: 'Exhibition', orientation: 'Orientation', other: 'Other',
};
const MAXIMUM_EVENT_CAPACITY = 1000;

/* ---------------------------------------------------------------------
   Shared: "Check / Retrieve data from Events & Registrations Database"
   --------------------------------------------------------------------- */

/** Number of registered students per event id (no names, so students can read it). */
export async function retrieveRegistrationCounts() {
  const { data, error } = await supabaseClient.rpc('get_event_registration_counts');
  if (error) throw error;
  const registeredCountByEventId = new Map();
  for (const countRow of data || []) registeredCountByEventId.set(countRow.event_id, Number(countRow.registered_count));
  return registeredCountByEventId;
}

/** The signed-in student's registrations, by event id. */
export async function retrieveMyRegistrations(userId) {
  const { data, error } = await supabaseClient
    .from('event_registrations')
    .select('event_id, registration_status, has_attended, cancellation_reason')
    .eq('user_id', userId);
  if (error) throw error;
  const myRegistrationByEventId = new Map();
  for (const registration of data) myRegistrationByEventId.set(registration.event_id, registration);
  return myRegistrationByEventId;
}

/** Every event, newest start first. */
export async function retrieveAllEvents() {
  const { data, error } = await supabaseClient.from('events').select('*').order('event_start', { ascending: false });
  if (error) throw error;
  return data;
}

/** Decision "Searched Event Found?" — events whose title, ID, speaker or venue contains the search text. */
export function findSearchedEvents(events, searchText) {
  const cleanedSearchText = (searchText || '').trim().toLowerCase();
  if (!cleanedSearchText) return [];
  const foundEvents = [];
  for (const libraryEvent of events) {
    const searchableText = [libraryEvent.event_title, libraryEvent.event_code, libraryEvent.event_speaker, libraryEvent.event_venue].join(' ').toLowerCase();
    if (searchableText.includes(cleanedSearchText)) foundEvents.push(libraryEvent);
  }
  return foundEvents;
}

/* ---------------------------------------------------------------------
   6.1 Student — Register for Event
   --------------------------------------------------------------------- */

/** Scheduled events that have not started yet, soonest first. */
export async function retrieveUpcomingEvents() {
  const { data, error } = await supabaseClient
    .from('events')
    .select('*')
    .eq('event_status', 'scheduled')
    .gt('event_start', new Date().toISOString())
    .order('event_start');
  if (error) throw error;
  return data;
}

/** Decision "Is Event Capacity Still Available?" — uses fresh counts from the database. */
export async function isEventCapacityStillAvailable(libraryEvent) {
  const latestCounts = await retrieveRegistrationCounts();
  const registeredCount = latestCounts.get(libraryEvent.id) || 0;
  return registeredCount < libraryEvent.event_capacity;
}

/** "Register for Event" + "Update Events & Registrations Database". */
export async function registerForEvent(eventId) {
  const { error } = await supabaseClient.rpc('register_for_event', { p_event_id: eventId });
  if (error) throw error;
}

/** True when the database said the event filled up (the "No" branch of the capacity decision). */
export function isEventFullError(registrationError) {
  return /capacity is full/i.test(registrationError?.message || '');
}

/* ---------------------------------------------------------------------
   6.1 Staff — Host Event / 6.3 Staff — Edit Event Details
   --------------------------------------------------------------------- */

/**
 * Decision "All Details Valid?" for 6.1 Staff and 6.3 Staff.
 * Returns { fieldName: message } — empty when valid. existingEvent is null when hosting a new event.
 */
export function validateEventDetails(eventDetails, existingEvent = null, registeredCount = 0) {
  const validationErrors = {};
  const capacity = Number(eventDetails.event_capacity);
  if ((eventDetails.event_title || '').trim().length < 5) validationErrors.event_title = 'Enter a title (at least 5 characters).';
  if ((eventDetails.event_speaker || '').trim().length < 3) validationErrors.event_speaker = "Enter the speaker's name.";
  if ((eventDetails.event_description || '').trim().length < 20) validationErrors.event_description = 'Describe the event (at least 20 characters).';
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAXIMUM_EVENT_CAPACITY) {
    validationErrors.event_capacity = `Capacity must be a whole number from 1 to ${MAXIMUM_EVENT_CAPACITY}.`;
  } else if (capacity < registeredCount) {
    validationErrors.event_capacity = `Capacity cannot be lower than the ${registeredCount} student(s) already registered.`;
  }

  // Date & Time: a date, a start time and an end time later the same day
  if (!eventDetails.event_date) validationErrors.event_date = 'Choose a date.';
  if (!eventDetails.start_time || !eventDetails.end_time) {
    validationErrors.start_time = 'Enter the start and end time.';
  } else if (eventDetails.end_time <= eventDetails.start_time) {
    validationErrors.start_time = 'The event must end after it starts.';
  }
  if (!validationErrors.event_date && !validationErrors.start_time) {
    const eventStart = new Date(fromLibraryDateTimeInputValue(`${eventDetails.event_date}T${eventDetails.start_time}`));
    const isStartChanged = !existingEvent || eventStart.getTime() !== new Date(existingEvent.event_start).getTime();
    if (isStartChanged && eventStart <= new Date()) validationErrors.event_date = 'The event must start in the future.';
  }
  return validationErrors;
}

/** Turns the form's date + times into the values the database functions expect. */
function toEventParameters(eventDetails) {
  return {
    p_event_title: eventDetails.event_title,
    p_event_speaker: eventDetails.event_speaker,
    p_event_description: eventDetails.event_description,
    p_event_capacity: Number(eventDetails.event_capacity),
    p_event_start: fromLibraryDateTimeInputValue(`${eventDetails.event_date}T${eventDetails.start_time}`),
    p_event_end: fromLibraryDateTimeInputValue(`${eventDetails.event_date}T${eventDetails.end_time}`),
    p_event_category: eventDetails.event_category,
    p_event_venue: eventDetails.event_venue,
  };
}

/** "Create New Event" → "Update New Event ID" → "Update New Event to Event & Registrations Database". */
export async function createNewEvent(eventDetails) {
  const { data, error } = await supabaseClient.rpc('create_event', toEventParameters(eventDetails));
  if (error) throw error;
  return data; // { event_id, event_code }
}

/** 6.3 Staff: "Update Event Details". */
export async function updateEventDetails(eventId, eventDetails) {
  const { data, error } = await supabaseClient.rpc('update_event_details', { p_event_id: eventId, ...toEventParameters(eventDetails) });
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   6.2 Staff — Event & Registrations Records
   --------------------------------------------------------------------- */

/** "Display Event & Registrations Records": registrations (with names) and feedback for one event. */
export async function retrieveEventRegistrationRecords(eventId) {
  const [registrationsResult, feedbackResult] = await Promise.all([
    supabaseClient.from('event_registrations')
      .select('*, profiles(full_name, library_identifier, email)')
      .eq('event_id', eventId)
      .order('registered_at'),
    supabaseClient.from('event_feedback')
      .select('feedback_rating, feedback_comment, created_at, profiles(full_name)')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false }),
  ]);
  if (registrationsResult.error) throw registrationsResult.error;
  if (feedbackResult.error) throw feedbackResult.error;
  return { registrations: registrationsResult.data, feedbackRows: feedbackResult.data };
}

/* ---------------------------------------------------------------------
   6.3 Student — Event Feedback
   --------------------------------------------------------------------- */

/** "Select Registered or Participated Events": ended events the student registered for or attended, with any feedback already sent. */
export async function retrieveFeedbackEvents(userId) {
  const { data, error } = await supabaseClient
    .from('event_registrations')
    .select('registration_status, has_attended, events!inner(id, event_code, event_title, event_start, event_end, event_status)')
    .eq('user_id', userId)
    .lt('events.event_end', new Date().toISOString());
  if (error) throw error;
  const { data: myFeedback, error: feedbackError } = await supabaseClient
    .from('event_feedback').select('event_id, feedback_rating, feedback_comment').eq('user_id', userId);
  if (feedbackError) throw feedbackError;

  const feedbackByEventId = new Map();
  for (const feedback of myFeedback) feedbackByEventId.set(feedback.event_id, feedback);
  const feedbackEvents = [];
  for (const registration of data) {
    if (registration.registration_status !== 'registered' && !registration.has_attended) continue;
    feedbackEvents.push({ ...registration.events, hasAttended: registration.has_attended, myFeedback: feedbackByEventId.get(registration.events.id) || null });
  }
  feedbackEvents.sort((firstEvent, secondEvent) => new Date(secondEvent.event_start) - new Date(firstEvent.event_start));
  return feedbackEvents;
}

/** Decision "All Details Valid?" (6.3 Student). Returns { fieldName: message } — empty when valid. */
export function validateFeedback(feedbackDetails) {
  const validationErrors = {};
  const rating = Number(feedbackDetails.feedback_rating);
  const commentLength = (feedbackDetails.feedback_comment || '').trim().length;
  if (!feedbackDetails.event_id) validationErrors.event_id = 'Select an event.';
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) validationErrors.feedback_rating = 'Choose a rating from 1 to 5 stars.';
  if (commentLength < 10 || commentLength > 1000) validationErrors.feedback_comment = 'Write between 10 and 1000 characters.';
  return validationErrors;
}

/** "Send Feedback to Staff". */
export async function sendFeedbackToStaff(feedbackDetails) {
  const { data, error } = await supabaseClient.rpc('send_event_feedback', {
    p_event_id: feedbackDetails.event_id,
    p_feedback_rating: Number(feedbackDetails.feedback_rating),
    p_feedback_comment: feedbackDetails.feedback_comment,
  });
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   6.4 Student — Cancel Registrations / 6.4 Staff — Cancel Event
   --------------------------------------------------------------------- */

/** "Select Registered Events": the student's registrations for events that have not started. */
export async function retrieveCancellableRegistrations(userId) {
  const { data, error } = await supabaseClient
    .from('event_registrations')
    .select('event_id, registered_at, events!inner(event_code, event_title, event_start, event_end, event_venue, event_status)')
    .eq('user_id', userId)
    .eq('registration_status', 'registered')
    .gt('events.event_start', new Date().toISOString());
  if (error) throw error;
  return data.filter((registration) => registration.events.event_status === 'scheduled')
    .sort((firstRegistration, secondRegistration) => new Date(firstRegistration.events.event_start) - new Date(secondRegistration.events.event_start));
}

/** "Cancel Selected Registrations". Returns how many were cancelled. */
export async function cancelSelectedRegistrations(eventIds, cancellationReason) {
  const { data: cancelledCount, error } = await supabaseClient.rpc('cancel_event_registrations', {
    p_event_ids: eventIds,
    p_cancellation_reason: cancellationReason,
  });
  if (error) throw error;
  return cancelledCount;
}

/** "Delete Selected Event" (kept as cancelled with the reason, so registered students can see it). */
export async function cancelSelectedEvent(eventId, cancellationReason) {
  const { data, error } = await supabaseClient.rpc('cancel_event', { p_event_id: eventId, p_cancellation_reason: cancellationReason });
  if (error) throw error;
  return data; // { event_id, registered_count }
}

/** "Write reason of Cancellation" must say something. Returns an error message or ''. */
export function validateCancellationReason(reasonText, minimumLength = 3) {
  if ((reasonText || '').trim().length < minimumLength) return `Please write the reason (at least ${minimumLength} characters).`;
  return '';
}
```

## `js/pages/shared/events-page.js`

6.1–6.4 Student: register, details, cancel, feedback.

```javascript
/**
 * MODULE 6 — Events & Workshops (students; staff see the event details tab only)
 *   6.1 Student  Register Events & Workshops
 *   6.2 Student  View Event Details
 *   6.3 Student  Event Feedback
 *   6.4 Student  Cancel Registrations
 * Staff host, edit and cancel events on Event Management (6.1 – 6.4 Staff).
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  EVENT_CATEGORY_LABELS, cancelSelectedRegistrations, findSearchedEvents, isEventCapacityStillAvailable, isEventFullError,
  registerForEvent, retrieveAllEvents, retrieveCancellableRegistrations, retrieveFeedbackEvents, retrieveMyRegistrations,
  retrieveRegistrationCounts, retrieveUpcomingEvents, sendFeedbackToStaff, validateCancellationReason, validateFeedback,
} from '../../modules/module-6-events-and-workshops.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, formatDate, formatTime, getErrorMessage, icon,
  refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast, waitForAnswerButton,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadEventHistory } from '../../core/history-sources.js';

// Start → Student Opens Events & Workshops
const userProfile = await startProtectedPage({ activePageKey: 'events', pageTitle: 'Events & Workshops' });
const isStaffUser = isStaffProfile(userProfile);
const { selectTab } = setupTabs(document.getElementById('event-tabs'));
if (isStaffUser) {
  // Staff manage events on Event Management; here they can look events up
  document.getElementById('manage-events-link').hidden = false;
  for (const tabId of ['register-tab', 'cancel-registrations-tab', 'feedback-tab']) document.getElementById(tabId).hidden = true;
  selectTab(document.getElementById('details-tab'));
} else if (window.location.hash === '#feedback') {
  selectTab(document.getElementById('feedback-tab'));
} else if (window.location.hash === '#my-registrations') {
  selectTab(document.getElementById('cancel-registrations-tab'));
}

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function formatEventWhen(libraryEvent) {
  return `${formatDate(libraryEvent.event_start)}, ${formatTime(libraryEvent.event_start)}–${formatTime(libraryEvent.event_end)}`;
}

/** One event card. actionHtml is the button or badge at the bottom. */
function renderEventCard(libraryEvent, registeredCount, actionHtml) {
  const capacityPercentage = Math.min(100, Math.round((registeredCount / libraryEvent.event_capacity) * 100));
  return `
    <article class="card event-card" aria-labelledby="event-title-${libraryEvent.id}">
      <div class="cluster" style="gap:0.4rem">
        <span class="chip">${escapeHtml(EVENT_CATEGORY_LABELS[libraryEvent.event_category] || libraryEvent.event_category)}</span>
        ${libraryEvent.event_code ? `<span class="chip">${escapeHtml(libraryEvent.event_code)}</span>` : ''}
        ${libraryEvent.event_status !== 'scheduled' ? createStatusBadge(libraryEvent.event_status) : ''}
      </div>
      <h3 id="event-title-${libraryEvent.id}" style="margin:0.35rem 0 0.2rem">${escapeHtml(libraryEvent.event_title)}</h3>
      <p class="text-muted" style="font-size:0.85rem;margin:0">${formatEventWhen(libraryEvent)} · ${escapeHtml(libraryEvent.event_venue || 'Library')}</p>
      ${libraryEvent.event_speaker ? `<p style="font-size:0.85rem;margin:0">${icon('mic')} ${escapeHtml(libraryEvent.event_speaker)}</p>` : ''}
      <p style="font-size:0.9rem;margin:0">${escapeHtml(libraryEvent.event_description || '')}</p>
      ${libraryEvent.event_status === 'cancelled' && libraryEvent.cancellation_reason ? `<div class="notice is-warning">${icon('calendar-x')}<p>Cancelled: ${escapeHtml(libraryEvent.cancellation_reason)}</p></div>` : ''}
      <div>
        <div class="cluster-between" style="font-size:0.8rem;margin-bottom:0.3rem"><span class="text-muted">${registeredCount} of ${libraryEvent.event_capacity} seats taken</span></div>
        <div class="capacity-bar" role="progressbar" aria-valuenow="${registeredCount}" aria-valuemin="0" aria-valuemax="${libraryEvent.event_capacity}" aria-label="Seats taken"><span style="width:${capacityPercentage}%"></span></div>
      </div>
      <div class="cluster" style="margin-top:auto">${actionHtml}</div>
    </article>`;
}

/* =====================================================================
   Flowchart 6.1 Student — Register Events & Workshops
   Select Register → Check Events & Registrations Database → Select Event → Is Event Capacity Still Available?
     No  → Display Event Capacity is Full → back to Select Event
     Yes → Register for Event → Update Events & Registrations Database → Display Event Registration Success → End
   ===================================================================== */
const registerEventsGrid = document.getElementById('register-events-grid');
let registerRunNumber = 0;   // a newer run (after a change) makes an older run stop waiting

async function registerForEventsFlow() {
  registerRunNumber += 1;
  const thisRunNumber = registerRunNumber;
  registerEventsGrid.innerHTML = renderLoadingState('Loading events…');

  // Check Events & Registrations Database
  const [upcomingEvents, registeredCountByEventId, myRegistrationByEventId] = await Promise.all([
    retrieveUpcomingEvents(), retrieveRegistrationCounts(), retrieveMyRegistrations(userProfile.id),
  ]);
  if (thisRunNumber !== registerRunNumber) return;
  if (upcomingEvents.length === 0) {
    registerEventsGrid.innerHTML = `<div style="grid-column:1/-1">${renderEmptyState({ iconName: 'calendar-x', title: 'No upcoming events yet' })}</div>`;
    return refreshIcons();
  }
  registerEventsGrid.innerHTML = upcomingEvents.map((libraryEvent) => {
    const isRegistered = myRegistrationByEventId.get(libraryEvent.id)?.registration_status === 'registered';
    const actionHtml = isRegistered
      ? '<span class="status-badge is-success">You\'re registered</span>'
      : `<button class="button button-primary button-small" data-answer="${libraryEvent.id}">${icon('calendar-plus')} Register</button>`;
    return renderEventCard(libraryEvent, registeredCountByEventId.get(libraryEvent.id) || 0, actionHtml);
  }).join('');
  refreshIcons();

  // The "No" arrow of "Is Event Capacity Still Available?" returns to this loop
  while (true) {
    // Input: Select Event
    const selectedEventId = await waitForAnswerButton(registerEventsGrid);
    if (thisRunNumber !== registerRunNumber) return;
    const selectedEvent = upcomingEvents.find((libraryEvent) => libraryEvent.id === selectedEventId);
    const registerButton = registerEventsGrid.querySelector(`[data-answer="${selectedEventId}"]`);
    setButtonLoading(registerButton, true, 'Checking…');

    // Decision: Is Event Capacity Still Available?
    if (!(await isEventCapacityStillAvailable(selectedEvent))) {
      // No → Display Event Capacity is Full → back to Select Event
      setButtonLoading(registerButton, false);
      showToast(`Event capacity is full: "${selectedEvent.event_title}". Please select another event.`, 'error');
      continue;
    }

    try {
      // Yes → Register for Event → Update Events & Registrations Database
      await registerForEvent(selectedEvent.id);
    } catch (registrationError) {
      setButtonLoading(registerButton, false);
      // The last seat may have gone a moment ago — still the "No" branch
      if (isEventFullError(registrationError)) showToast(`Event capacity is full: "${selectedEvent.event_title}". Please select another event.`, 'error');
      else showToast(getErrorMessage(registrationError), 'error');
      continue;
    }

    // Output: Display Event Registration Success → End
    showToast(`Registration successful: ${selectedEvent.event_title}, ${formatEventWhen(selectedEvent)}. Show your library card QR at the door.`);
    break;
  }
  // Ready for the next registration
  if (thisRunNumber === registerRunNumber) registerForEventsFlow();
}

/* =====================================================================
   Flowchart 6.2 Student — View Event Details
   Retrieve data from Events & Registrations Database → Display Events List Records → Searched Event Found?
     Yes → Display Event → End
     No  → End
   ===================================================================== */
const eventSearchForm = document.getElementById('event-search-form');
const eventSearchWaiter = createFormSubmissionWaiter(eventSearchForm);
const searchedEventContainer = document.getElementById('searched-event-container');
let detailsRunNumber = 0;

async function viewEventDetailsFlow() {
  detailsRunNumber += 1;
  const thisRunNumber = detailsRunNumber;

  // Retrieve data from Events & Registrations Database
  const [allEvents, registeredCountByEventId, myRegistrationByEventId] = await Promise.all([
    retrieveAllEvents(), retrieveRegistrationCounts(), isStaffUser ? new Map() : retrieveMyRegistrations(userProfile.id),
  ]);
  if (thisRunNumber !== detailsRunNumber) return;

  // Output: Display Events List Records
  document.getElementById('events-list-container').innerHTML = allEvents.length === 0
    ? renderEmptyState({ iconName: 'calendar', title: 'No events yet' })
    : `<table class="data-table is-responsive">
        <caption class="visually-hidden">All events</caption>
        <thead><tr><th>Event</th><th>When</th><th>Speaker</th><th>Seats</th><th>Status</th></tr></thead>
        <tbody>${allEvents.map((libraryEvent) => {
          const myRegistration = myRegistrationByEventId.get(libraryEvent.id);
          return `
          <tr>
            <td data-label="Event"><span class="table-primary-text">${escapeHtml(libraryEvent.event_title)}</span><br><small>${escapeHtml(libraryEvent.event_code || '')}</small></td>
            <td data-label="When">${formatEventWhen(libraryEvent)}</td>
            <td data-label="Speaker">${escapeHtml(libraryEvent.event_speaker || '—')}</td>
            <td data-label="Seats">${registeredCountByEventId.get(libraryEvent.id) || 0} / ${libraryEvent.event_capacity}</td>
            <td data-label="Status">${createStatusBadge(libraryEvent.event_status)}${myRegistration?.registration_status === 'registered' ? ' <span class="status-badge is-success">Registered</span>' : ''}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>`;
  refreshIcons();

  // Input: search text
  const searchValues = await eventSearchWaiter.nextSubmission();
  if (searchValues === null || thisRunNumber !== detailsRunNumber) return;

  // Decision: Searched Event Found?
  const foundEvents = findSearchedEvents(allEvents, searchValues.search_text);
  if (foundEvents.length > 0) {
    // Yes → Display Event
    searchedEventContainer.innerHTML = `<div class="grid grid-three-columns">${foundEvents.map((libraryEvent) => {
      const myRegistration = myRegistrationByEventId.get(libraryEvent.id);
      const statusHtml = myRegistration?.registration_status === 'registered' ? '<span class="status-badge is-success">You\'re registered</span>' : '';
      return renderEventCard(libraryEvent, registeredCountByEventId.get(libraryEvent.id) || 0, statusHtml);
    }).join('')}</div>`;
  } else {
    // No → End (nothing to display)
    searchedEventContainer.innerHTML = renderEmptyState({ iconName: 'search-x', title: 'No event found' });
  }
  refreshIcons();
  // Ready for the next search
  if (thisRunNumber === detailsRunNumber) viewEventDetailsFlow();
}

/* =====================================================================
   Flowchart 6.4 Student — Cancel Registrations
   Select Cancel Registrations → Select Registered Events → Write reason of Cancellation → Confirm Cancel?
     No  → End
     Yes → Cancel Selected Registrations → Display Registrations Cancelled → End
   ===================================================================== */
const cancelRegistrationsForm = document.getElementById('cancel-registrations-form');
const cancelRegistrationsWaiter = createFormSubmissionWaiter(cancelRegistrationsForm);
let cancelRunNumber = 0;

async function cancelRegistrationsFlow() {
  cancelRunNumber += 1;
  const thisRunNumber = cancelRunNumber;
  cancelRegistrationsWaiter.cancelPendingSubmission();

  // Select Registered Events (events that have not started)
  const registeredEventsList = document.getElementById('registered-events-list');
  const cancellableRegistrations = await retrieveCancellableRegistrations(userProfile.id);
  if (thisRunNumber !== cancelRunNumber) return;
  document.getElementById('cancel-registrations-button').disabled = cancellableRegistrations.length === 0;
  registeredEventsList.innerHTML = cancellableRegistrations.length === 0
    ? '<p class="text-muted">You have no upcoming event registrations.</p>'
    : cancellableRegistrations.map((registration) => `
      <label class="cluster card card-subtle" style="gap:0.75rem;flex-wrap:nowrap;cursor:pointer">
        <input type="checkbox" name="event_ids" value="${registration.event_id}">
        <span><strong>${escapeHtml(registration.events.event_title)}</strong> <small class="text-muted">${escapeHtml(registration.events.event_code || '')}</small><br>
          <small>${formatEventWhen(registration.events)} · ${escapeHtml(registration.events.event_venue || 'Library')}</small></span>
      </label>`).join('');

  while (true) {
    // Input: Select Registered Events + Write reason of Cancellation
    const formValues = await cancelRegistrationsWaiter.nextSubmission();
    if (formValues === null || thisRunNumber !== cancelRunNumber) return;
    const selectedEventIds = [...cancelRegistrationsForm.querySelectorAll('input[name="event_ids"]:checked')].map((checkbox) => checkbox.value);
    const inputErrors = {
      event_ids: selectedEventIds.length === 0 ? 'Select at least one registered event.' : '',
      cancellation_reason: validateCancellationReason(formValues.cancellation_reason),
    };
    showFieldErrors(cancelRegistrationsForm, inputErrors);
    if (inputErrors.event_ids || inputErrors.cancellation_reason) continue;

    // Decision: Confirm Cancel?
    const isCancelConfirmed = await confirmAction({
      title: 'Confirm cancel?',
      message: `Cancel ${selectedEventIds.length} registration(s)? Your seat(s) will be released for other students.`,
      confirmLabel: 'Yes, cancel', isDanger: true,
    });
    if (!isCancelConfirmed) break; // No → End

    const cancelButton = document.getElementById('cancel-registrations-button');
    setButtonLoading(cancelButton, true, 'Cancelling…');
    try {
      // Yes → Cancel Selected Registrations
      const cancelledCount = await cancelSelectedRegistrations(selectedEventIds, formValues.cancellation_reason);
      // Output: Display Registrations Cancelled → End
      showToast(`Registrations cancelled: ${cancelledCount}.`, 'information');
      cancelRegistrationsForm.reset();
    } catch (cancelError) {
      showToast(getErrorMessage(cancelError), 'error');
    }
    setButtonLoading(cancelButton, false);
    break;
  }
  // Ready for the next cancellation
  if (thisRunNumber === cancelRunNumber) cancelRegistrationsFlow();
}

/* =====================================================================
   Flowchart 6.3 Student — Event Feedback
   Select Event Feedback → Select Registered or Participated Events → Write Feedbacks → All Details Valid?
     No  → Display Validation Error → back to Write Feedbacks
     Yes → Send Feedback to Staff → Display Feedback Sent → End
   ===================================================================== */
const feedbackForm = document.getElementById('event-feedback-form');
const feedbackFormWaiter = createFormSubmissionWaiter(feedbackForm);
const feedbackMessage = document.getElementById('feedback-message');
let feedbackRunNumber = 0;

async function eventFeedbackFlow() {
  feedbackRunNumber += 1;
  const thisRunNumber = feedbackRunNumber;
  feedbackFormWaiter.cancelPendingSubmission();

  // Select Registered or Participated Events (events that have ended)
  const feedbackEvents = await retrieveFeedbackEvents(userProfile.id);
  if (thisRunNumber !== feedbackRunNumber) return;
  const feedbackEventSelect = document.getElementById('feedback-event-select');
  const chosenEventId = feedbackEventSelect.value;
  feedbackEventSelect.innerHTML = feedbackEvents.length === 0
    ? '<option value="">No finished events yet</option>'
    : '<option value="">Choose an event…</option>' + feedbackEvents.map((libraryEvent) =>
      `<option value="${libraryEvent.id}">${escapeHtml(libraryEvent.event_title)} · ${formatDate(libraryEvent.event_start)}${libraryEvent.hasAttended ? ' · attended' : ''}${libraryEvent.myFeedback ? ' · feedback sent' : ''}</option>`).join('');
  feedbackEventSelect.value = chosenEventId;
  document.getElementById('send-feedback-button').disabled = feedbackEvents.length === 0;

  // The "No" arrow of "All Details Valid?" returns to this loop
  while (true) {
    // Input: Write Feedbacks
    const feedbackDetails = await feedbackFormWaiter.nextSubmission();
    if (feedbackDetails === null || thisRunNumber !== feedbackRunNumber) return;

    // Decision: All Details Valid?
    const validationErrors = validateFeedback(feedbackDetails);
    showFieldErrors(feedbackForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Write Feedbacks
      feedbackMessage.innerHTML = `<div class="notice is-danger">${icon('circle-alert')}<p>Please fix the highlighted details.</p></div>`;
      refreshIcons();
      continue;
    }

    const sendButton = document.getElementById('send-feedback-button');
    setButtonLoading(sendButton, true, 'Sending…');
    try {
      // Yes → Send Feedback to Staff
      await sendFeedbackToStaff(feedbackDetails);
    } catch (sendError) {
      setButtonLoading(sendButton, false);
      feedbackMessage.innerHTML = `<div class="notice is-danger">${icon('circle-alert')}<p>${escapeHtml(getErrorMessage(sendError))}</p></div>`;
      refreshIcons();
      continue;
    }

    // Output: Display Feedback Sent → End
    setButtonLoading(sendButton, false);
    const sentEvent = feedbackEvents.find((libraryEvent) => libraryEvent.id === feedbackDetails.event_id);
    feedbackMessage.innerHTML = `<div class="notice is-success">${icon('circle-check')}<p>Feedback sent to the library staff for "${escapeHtml(sentEvent.event_title)}". Thank you!</p></div>`;
    refreshIcons();
    feedbackForm.reset();
    break;
  }
  if (thisRunNumber === feedbackRunNumber) eventFeedbackFlow();
}

/* ================= Start ================= */
viewEventDetailsFlow();
if (!isStaffUser) {
  registerForEventsFlow();
  cancelRegistrationsFlow();
  eventFeedbackFlow();
}

// Real-time: reload the lists when events or the student's registrations / feedback change
subscribeToTableChanges({
  channelName: 'events',
  tableNames: ['events', 'event_registrations', 'event_feedback'],
  onChange: () => {
    viewEventDetailsFlow();
    if (!isStaffUser) { registerForEventsFlow(); cancelRegistrationsFlow(); }
  },
  fallbackIntervalMilliseconds: 60000,
});

// History tab (Module 6): events attended or missed, and cancelled registrations
startHistoryTab({ loadHistoryItems: () => loadEventHistory({ userId: userProfile.id }), realtimeTables: ['event_registrations', 'events'] });
```

## `pages/shared/events.html`

Events & Workshops page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: Events & Workshops | layout: application | script: shared/events-page.js -->
<div class="page-header">
  <div>
    <h2>Events &amp; workshops</h2>
    <p>Register for library events, look up event details, cancel registrations and send feedback.</p>
  </div>
  <a class="button button-primary" href="../staff/event-management.html" id="manage-events-link" hidden><i data-lucide="calendar-cog"></i> Event Management</a>
</div>

<div class="tab-list" role="tablist" aria-label="Event sections" id="event-tabs">
  <button class="tab-button" role="tab" id="register-tab" aria-controls="register-panel" aria-selected="true" data-tab-key="register">Register</button>
  <button class="tab-button" role="tab" id="details-tab" aria-controls="details-panel" aria-selected="false" tabindex="-1" data-tab-key="details">Event details</button>
  <button class="tab-button" role="tab" id="cancel-registrations-tab" aria-controls="cancel-registrations-panel" aria-selected="false" tabindex="-1" data-tab-key="cancel">My registrations</button>
  <button class="tab-button" role="tab" id="feedback-tab" aria-controls="feedback-panel" aria-selected="false" tabindex="-1" data-tab-key="feedback">Event feedback</button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<!-- 6.1 Student: Register Events & Workshops -->
<section id="register-panel" role="tabpanel" aria-labelledby="register-tab">
  <div class="grid grid-three-columns" id="register-events-grid" aria-live="polite"></div>
</section>

<!-- 6.2 Student: View Event Details -->
<section id="details-panel" role="tabpanel" aria-labelledby="details-tab" hidden>
  <section class="card" style="margin-bottom:1rem">
    <form id="event-search-form" class="input-with-button" novalidate>
      <label for="event-search-input" class="visually-hidden">Search events</label>
      <input class="form-input" id="event-search-input" name="search_text" placeholder="Search by title, event ID, speaker or venue">
      <button class="button button-primary" type="submit"><i data-lucide="search"></i> Search</button>
    </form>
    <div id="searched-event-container" aria-live="polite" style="margin-top:1rem"></div>
  </section>
  <section class="card">
    <h3>All events</h3>
    <div class="table-wrapper" id="events-list-container"></div>
  </section>
</section>

<!-- 6.4 Student: Cancel Registrations -->
<section id="cancel-registrations-panel" role="tabpanel" aria-labelledby="cancel-registrations-tab" class="card" hidden>
  <form id="cancel-registrations-form" novalidate>
    <fieldset style="border:none;padding:0;margin:0">
      <legend class="form-label">Select the registered events to cancel</legend>
      <div id="registered-events-list" class="stack" style="gap:0.5rem;margin:0.5rem 0 1rem"></div>
      <span class="form-error" data-error-for="event_ids" hidden></span>
    </fieldset>
    <div class="form-field"><label class="form-label" for="registration-cancel-reason">Reason for cancelling</label>
      <textarea class="form-textarea" id="registration-cancel-reason" name="cancellation_reason" maxlength="300" placeholder="e.g. Clash with a class"></textarea>
      <span class="form-error" data-error-for="cancellation_reason" hidden></span></div>
    <div class="form-actions"><button class="button button-danger" type="submit" id="cancel-registrations-button">Cancel selected registrations</button></div>
  </form>
</section>

<!-- 6.3 Student: Event Feedback -->
<section id="feedback-panel" role="tabpanel" aria-labelledby="feedback-tab" class="card" hidden>
  <form id="event-feedback-form" class="form-grid" novalidate>
    <div class="form-field"><label class="form-label" for="feedback-event-select">Event you registered for or took part in</label>
      <select class="form-select" id="feedback-event-select" name="event_id"></select>
      <span class="form-error" data-error-for="event_id" hidden></span></div>
    <fieldset class="form-field" style="border:none;padding:0;margin:0">
      <legend class="form-label">Your rating</legend>
      <div class="star-rating">
        <input type="radio" name="feedback_rating" id="rating-5" value="5"><label for="rating-5" title="5 stars"><span aria-hidden="true">★</span><span class="visually-hidden">5 stars</span></label>
        <input type="radio" name="feedback_rating" id="rating-4" value="4"><label for="rating-4" title="4 stars"><span aria-hidden="true">★</span><span class="visually-hidden">4 stars</span></label>
        <input type="radio" name="feedback_rating" id="rating-3" value="3"><label for="rating-3" title="3 stars"><span aria-hidden="true">★</span><span class="visually-hidden">3 stars</span></label>
        <input type="radio" name="feedback_rating" id="rating-2" value="2"><label for="rating-2" title="2 stars"><span aria-hidden="true">★</span><span class="visually-hidden">2 stars</span></label>
        <input type="radio" name="feedback_rating" id="rating-1" value="1"><label for="rating-1" title="1 star"><span aria-hidden="true">★</span><span class="visually-hidden">1 star</span></label>
      </div>
      <span class="form-error" data-error-for="feedback_rating" hidden></span>
    </fieldset>
    <div class="form-field"><label class="form-label" for="feedback-comment-input">Your feedback</label>
      <textarea class="form-textarea" id="feedback-comment-input" name="feedback_comment" maxlength="1000" placeholder="What did you like? What could be better?"></textarea>
      <span class="form-error" data-error-for="feedback_comment" hidden></span></div>
    <div id="feedback-message" aria-live="assertive"></div>
    <div class="form-actions"><button class="button button-primary" type="submit" id="send-feedback-button"><i data-lucide="send"></i> Send feedback</button></div>
  </form>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Events you attended or missed, and registrations that were cancelled.</p>
    <div id="module-history-container"></div>
  </div>
</section>
```

## `js/pages/staff/event-management-page.js`

6.1–6.4 Staff: host, records, edit, cancel events.

```javascript
/**
 * MODULE 6 (Staff) — Event Management
 *   6.1 Staff  Host Events & Workshops
 *   6.2 Staff  View Event Details (events list & registrations records)
 *   6.3 Staff  Edit Event Details
 *   6.4 Staff  Cancel Events
 * Also kept from the DFD: check-in by Student ID / QR scan and the attendee CSV download.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { openCameraScannerModal, retrieveLinkedUserAccount } from '../../core/qr-code-helpers.js';
import {
  EVENT_CATEGORY_LABELS, cancelSelectedEvent, createNewEvent, findSearchedEvents, retrieveAllEvents, retrieveEventRegistrationRecords,
  retrieveRegistrationCounts, updateEventDetails, validateCancellationReason, validateEventDetails,
} from '../../modules/module-6-events-and-workshops.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, formatDate, formatDateTime, formatTime, getErrorMessage,
  getLibraryTodayDateString, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, showToast,
  toLibraryDateTimeInputValue, setupTabs,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadEventHistory } from '../../core/history-sources.js';

// Start → Staff Opens Events & Workshops
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'event-management', pageTitle: 'Event Management' });
const eventsContainer = document.getElementById('staff-events-container');
let allEvents = [];
let registeredCountByEventId = new Map();

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function showModalMessage(modalElement, message) {
  modalElement.querySelector('.modal-message').innerHTML = message
    ? `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

function formatEventWhen(libraryEvent) {
  return `${formatDate(libraryEvent.event_start)}, ${formatTime(libraryEvent.event_start)}–${formatTime(libraryEvent.event_end)}`;
}

/** "Display Event & Registrations Records" — event details, registrations table and feedback for one event. */
function renderEventAndRegistrationsRecords(libraryEvent, { registrations, feedbackRows }) {
  const registeredRows = registrations.filter((registration) => registration.registration_status === 'registered');
  const cancelledRows = registrations.filter((registration) => registration.registration_status === 'cancelled');
  let averageRating = '—';
  if (feedbackRows.length > 0) {
    let ratingTotal = 0;
    for (const feedback of feedbackRows) ratingTotal += feedback.feedback_rating;
    averageRating = `${(ratingTotal / feedbackRows.length).toFixed(1)}★`;
  }
  return `
    <div class="cluster" style="gap:0.4rem;margin-bottom:0.25rem">
      <span class="chip">${escapeHtml(libraryEvent.event_code || '—')}</span>
      <span class="chip">${escapeHtml(EVENT_CATEGORY_LABELS[libraryEvent.event_category] || libraryEvent.event_category)}</span>
      ${createStatusBadge(libraryEvent.event_status)}
    </div>
    <h3 style="margin:0.25rem 0">${escapeHtml(libraryEvent.event_title)}</h3>
    <p class="text-muted" style="margin:0">${formatEventWhen(libraryEvent)} · ${escapeHtml(libraryEvent.event_venue || 'Library')} · Speaker: ${escapeHtml(libraryEvent.event_speaker || '—')}</p>
    <p>${escapeHtml(libraryEvent.event_description || '')}</p>
    ${libraryEvent.cancellation_reason ? `<div class="notice is-warning" style="margin-bottom:1rem">${icon('calendar-x')}<p>Cancelled: ${escapeHtml(libraryEvent.cancellation_reason)}</p></div>` : ''}
    <div class="grid grid-three-columns" style="margin-bottom:1rem">
      <div class="card card-subtle"><span class="statistic-value">${registeredRows.length}/${libraryEvent.event_capacity}</span><br><span class="statistic-label">Registered</span></div>
      <div class="card card-subtle"><span class="statistic-value">${registeredRows.filter((registration) => registration.has_attended).length}</span><br><span class="statistic-label">Checked in</span></div>
      <div class="card card-subtle"><span class="statistic-value">${averageRating}</span><br><span class="statistic-label">${feedbackRows.length} feedback</span></div>
    </div>
    ${registrations.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Registrations</caption>
      <thead><tr><th>Name</th><th>ID</th><th>Registered</th><th>Status</th><th>Attended</th></tr></thead>
      <tbody>${[...registeredRows, ...cancelledRows].map((registration) => `
        <tr>
          <td data-label="Name" class="table-primary-text">${escapeHtml(registration.profiles.full_name)}</td>
          <td data-label="ID">${escapeHtml(registration.profiles.library_identifier)}</td>
          <td data-label="Registered">${formatDateTime(registration.registered_at)}</td>
          <td data-label="Status">${createStatusBadge(registration.registration_status)}${registration.cancellation_reason ? `<br><small>${escapeHtml(registration.cancellation_reason)}</small>` : ''}</td>
          <td data-label="Attended">${registration.has_attended ? 'Yes' : 'No'}</td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'users-round', title: 'No registrations yet' })}
    <h4 style="margin-top:1.25rem">Feedback</h4>
    ${feedbackRows.length ? `<ul class="item-list">${feedbackRows.map((feedback) => `
      <li class="item-list-row" style="align-items:flex-start">
        <span class="item-list-icon">${icon('message-square')}</span>
        <div class="item-list-content"><p class="item-list-title">${'★'.repeat(feedback.feedback_rating)}${'☆'.repeat(5 - feedback.feedback_rating)} · ${escapeHtml(feedback.profiles.full_name)}</p>
        <p class="item-list-meta">${escapeHtml(feedback.feedback_comment || 'No comment')}</p></div>
      </li>`).join('')}</ul>` : '<p class="text-muted">No feedback yet. Students can send feedback after the event ends.</p>'}`;
}

/* =====================================================================
   Flowchart 6.2 Staff — View Event Details
   Retrieve data from Events & Registrations Database → Display Events List & Registrations Records → Searched Event Found?
     Yes → Display Event & Registrations Records → End
     No  → End
   ===================================================================== */
const staffSearchForm = document.getElementById('staff-event-search-form');
const staffSearchWaiter = createFormSubmissionWaiter(staffSearchForm);
const staffSearchedEventContainer = document.getElementById('staff-searched-event-container');
let detailsRunNumber = 0;

function displayEventsList() {
  const timeFilter = document.getElementById('event-time-filter').value;
  const now = new Date();
  const shownEvents = [];
  for (const libraryEvent of allEvents) {
    const hasEnded = new Date(libraryEvent.event_end) < now;
    if (timeFilter === 'upcoming' && hasEnded) continue;
    if (timeFilter === 'past' && !hasEnded) continue;
    shownEvents.push(libraryEvent);
  }
  if (timeFilter === 'upcoming') shownEvents.reverse(); // soonest first

  eventsContainer.innerHTML = shownEvents.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Events</caption>
      <thead><tr><th>Event</th><th>When</th><th>Speaker</th><th>Registered</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${shownEvents.map((libraryEvent) => `
        <tr>
          <td data-label="Event"><span class="table-primary-text">${escapeHtml(libraryEvent.event_title)}</span><br><small>${escapeHtml(libraryEvent.event_code || '')} · ${escapeHtml(libraryEvent.event_venue || 'Library')}</small></td>
          <td data-label="When">${formatEventWhen(libraryEvent)}</td>
          <td data-label="Speaker">${escapeHtml(libraryEvent.event_speaker || '—')}</td>
          <td data-label="Registered">${registeredCountByEventId.get(libraryEvent.id) || 0} / ${libraryEvent.event_capacity}</td>
          <td data-label="Status">${createStatusBadge(libraryEvent.event_status)}</td>
          <td class="table-actions">
            <button class="button button-primary button-small" data-open-records="${libraryEvent.id}">${icon('users-round')} Records</button>
            ${libraryEvent.event_status === 'scheduled' ? `
              <button class="button button-secondary button-small" data-edit-event="${libraryEvent.id}">${icon('pencil')} Edit</button>
              <button class="button button-ghost button-small" data-cancel-event="${libraryEvent.id}">${icon('calendar-x')} Cancel</button>` : ''}
          </td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'calendar', title: 'No events in this view' });
  refreshIcons();
}

async function viewEventDetailsFlow() {
  detailsRunNumber += 1;
  const thisRunNumber = detailsRunNumber;
  if (!allEvents.length) eventsContainer.innerHTML = renderLoadingState();

  // Retrieve data from Events & Registrations Database
  try {
    [allEvents, registeredCountByEventId] = await Promise.all([retrieveAllEvents(), retrieveRegistrationCounts()]);
  } catch (loadError) {
    eventsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load events', message: getErrorMessage(loadError) });
    return refreshIcons();
  }
  if (thisRunNumber !== detailsRunNumber) return;

  // Output: Display Events List & Registrations Records
  displayEventsList();

  // Input: search text
  const searchValues = await staffSearchWaiter.nextSubmission();
  if (searchValues === null || thisRunNumber !== detailsRunNumber) return;

  // Decision: Searched Event Found?
  const foundEvents = findSearchedEvents(allEvents, searchValues.search_text);
  if (foundEvents.length > 0) {
    // Yes → Display Event & Registrations Records
    staffSearchedEventContainer.innerHTML = renderLoadingState();
    let recordsHtml = '';
    for (const foundEvent of foundEvents) {
      const eventRecords = await retrieveEventRegistrationRecords(foundEvent.id);
      recordsHtml += `<section class="card card-subtle" style="margin-bottom:1rem">${renderEventAndRegistrationsRecords(foundEvent, eventRecords)}</section>`;
    }
    staffSearchedEventContainer.innerHTML = recordsHtml;
  } else {
    // No → End (nothing to display)
    staffSearchedEventContainer.innerHTML = renderEmptyState({ iconName: 'search-x', title: 'No event found' });
  }
  refreshIcons();
  if (thisRunNumber === detailsRunNumber) viewEventDetailsFlow();
}
document.getElementById('event-time-filter').addEventListener('change', displayEventsList);

// Select Event (Records / Edit / Cancel buttons on each row)
eventsContainer.addEventListener('click', (event) => {
  const actionButton = event.target.closest('button');
  if (!actionButton) return;
  const findEvent = (eventId) => allEvents.find((libraryEvent) => libraryEvent.id === eventId);
  if (actionButton.dataset.openRecords) openRegistrationsRecordsModal(findEvent(actionButton.dataset.openRecords));
  if (actionButton.dataset.editEvent) editEventDetailsFlow(findEvent(actionButton.dataset.editEvent));
  if (actionButton.dataset.cancelEvent) cancelEventFlow(findEvent(actionButton.dataset.cancelEvent));
});

/* ================= Event form (shared by 6.1 Host and 6.3 Edit) ================= */
function renderEventFormHtml(libraryEvent) {
  const fieldValue = (fieldName) => escapeHtml(libraryEvent?.[fieldName] ?? '');
  const startValue = libraryEvent ? toLibraryDateTimeInputValue(libraryEvent.event_start) : `${getLibraryTodayDateString(7)}T14:00`;
  const endValue = libraryEvent ? toLibraryDateTimeInputValue(libraryEvent.event_end) : `${getLibraryTodayDateString(7)}T16:00`;
  return `
    <div class="modal-message" aria-live="assertive"></div>
    <form id="event-details-form" class="form-grid has-two-columns" novalidate>
      <div class="form-field spans-full"><label class="form-label" for="event-title-input">Event title</label>
        <input class="form-input" id="event-title-input" name="event_title" maxlength="120" value="${fieldValue('event_title')}">
        <span class="form-error" data-error-for="event_title" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-speaker-input">Speaker</label>
        <input class="form-input" id="event-speaker-input" name="event_speaker" maxlength="120" value="${fieldValue('event_speaker')}" placeholder="e.g. Dr. Lee, Faculty of Computing">
        <span class="form-error" data-error-for="event_speaker" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-capacity-input">Capacity</label>
        <input class="form-input" type="number" min="1" max="1000" id="event-capacity-input" name="event_capacity" value="${libraryEvent ? libraryEvent.event_capacity : 30}">
        <span class="form-error" data-error-for="event_capacity" hidden></span></div>
      <div class="form-field spans-full"><label class="form-label" for="event-description-input">Description</label>
        <textarea class="form-textarea" id="event-description-input" name="event_description" maxlength="2000">${fieldValue('event_description')}</textarea>
        <span class="form-error" data-error-for="event_description" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-date-input">Date</label>
        <input class="form-input" type="date" id="event-date-input" name="event_date" value="${startValue.slice(0, 10)}">
        <span class="form-error" data-error-for="event_date" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-start-time-input">Time (start – end)</label>
        <div class="cluster" style="flex-wrap:nowrap;gap:0.5rem">
          <input class="form-input" type="time" id="event-start-time-input" name="start_time" value="${startValue.slice(11, 16)}" aria-label="Start time">
          <input class="form-input" type="time" id="event-end-time-input" name="end_time" value="${endValue.slice(11, 16)}" aria-label="End time">
        </div>
        <span class="form-error" data-error-for="start_time" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-category-select">Category</label>
        <select class="form-select" id="event-category-select" name="event_category">
          ${Object.entries(EVENT_CATEGORY_LABELS).map(([eventCategory, label]) => `<option value="${eventCategory}" ${(libraryEvent?.event_category || 'workshop') === eventCategory ? 'selected' : ''}>${label}</option>`).join('')}
        </select></div>
      <div class="form-field"><label class="form-label" for="event-venue-input">Venue</label>
        <input class="form-input" id="event-venue-input" name="event_venue" maxlength="80" value="${fieldValue('event_venue')}" placeholder="Event Hall"></div>
    </form>`;
}

/* =====================================================================
   Flowchart 6.1 Staff — Host Events & Workshops
   Enter new Event Title, Speaker, Description, Capacity, Date & Time → All Details Valid?
     No  → Display Validation Error → back to Enter details
     Yes → Create New Event → Update New Event ID → Update New Event to Event & Registrations Database
           → Display New Event Created → End
   ===================================================================== */
async function hostEventFlow() {
  const { modalElement, closeModal } = openModal({
    title: 'Host a new event',
    isWide: true,
    bodyHtml: renderEventFormHtml(null),
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="event-details-form" id="create-event-button">Create event</button>',
    onClose: () => eventFormWaiter.cancel(),
  });
  const eventForm = modalElement.querySelector('#event-details-form');
  const eventFormWaiter = createFormSubmissionWaiter(eventForm);

  // The "No" arrow of "All Details Valid?" returns to this loop
  while (true) {
    // Input: Enter new Event Title, Speaker, Description, Capacity, Date & Time
    const eventDetails = await eventFormWaiter.nextSubmission();
    if (eventDetails === null) return;

    // Decision: All Details Valid?
    const validationErrors = validateEventDetails(eventDetails);
    showFieldErrors(eventForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Enter details
      showModalMessage(modalElement, 'Please fix the highlighted details.');
      continue;
    }

    const createButton = modalElement.querySelector('#create-event-button');
    setButtonLoading(createButton, true, 'Creating…');
    try {
      // Yes → Create New Event → Update New Event ID → Update New Event to Event & Registrations Database
      const newEvent = await createNewEvent(eventDetails);
      // Output: Display New Event Created → End
      closeModal();
      showToast(`New event created: ${eventDetails.event_title} (ID ${newEvent.event_code}). Students can register now.`);
      viewEventDetailsFlow();
      return;
    } catch (createError) {
      setButtonLoading(createButton, false);
      showModalMessage(modalElement, getErrorMessage(createError));
    }
  }
}
document.getElementById('host-event-button').addEventListener('click', hostEventFlow);

/* =====================================================================
   Flowchart 6.3 Staff — Edit Event Details
   Select Event → Edit Details → All Details Valid?
     No  → Display Validation Error → back to Edit Details
     Yes → Confirm Changes?  No → End
           Yes → Update Event Details → Display Change Success → End
   ===================================================================== */
async function editEventDetailsFlow(libraryEvent) {
  const registeredCount = registeredCountByEventId.get(libraryEvent.id) || 0;
  const { modalElement, closeModal } = openModal({
    title: `Edit ${libraryEvent.event_code || 'event'}`,
    isWide: true,
    bodyHtml: renderEventFormHtml(libraryEvent),
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="event-details-form" id="save-event-button">Save changes</button>',
    onClose: () => eventFormWaiter.cancel(),
  });
  const eventForm = modalElement.querySelector('#event-details-form');
  const eventFormWaiter = createFormSubmissionWaiter(eventForm);

  // The "No" arrow of "All Details Valid?" returns to this loop
  while (true) {
    // Input: Edit Details
    const eventDetails = await eventFormWaiter.nextSubmission();
    if (eventDetails === null) return;

    // Decision: All Details Valid?
    const validationErrors = validateEventDetails(eventDetails, libraryEvent, registeredCount);
    showFieldErrors(eventForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Edit Details
      showModalMessage(modalElement, 'Please fix the highlighted details.');
      continue;
    }

    // Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Save the changes to "${eventDetails.event_title}"? ${registeredCount} registered student(s) will see the new details.`,
      confirmLabel: 'Yes, save',
    });
    if (!isChangeConfirmed) {
      closeModal();
      return; // No → End
    }

    const saveButton = modalElement.querySelector('#save-event-button');
    setButtonLoading(saveButton, true, 'Saving…');
    try {
      // Yes → Update Event Details
      await updateEventDetails(libraryEvent.id, eventDetails);
      // Output: Display Change Success → End
      closeModal();
      showToast(`Changes saved for ${eventDetails.event_title}.`);
      viewEventDetailsFlow();
      return;
    } catch (updateError) {
      setButtonLoading(saveButton, false);
      showModalMessage(modalElement, getErrorMessage(updateError));
    }
  }
}

/* =====================================================================
   Flowchart 6.4 Staff — Cancel Events
   Select an Event → Write reason of Cancellation → Confirm Cancel?
     No  → End
     Yes → Delete Selected Event → Display Event Cancelled → End
   ===================================================================== */
async function cancelEventFlow(libraryEvent) {
  const registeredCount = registeredCountByEventId.get(libraryEvent.id) || 0;
  const { modalElement, closeModal } = openModal({
    title: 'Cancel event',
    bodyHtml: `
      <p><strong>${escapeHtml(libraryEvent.event_title)}</strong> (${escapeHtml(libraryEvent.event_code || '')})<br>${formatEventWhen(libraryEvent)} · ${registeredCount} registered</p>
      <form id="cancel-event-form" class="form-field" novalidate>
        <label class="form-label" for="event-cancel-reason">Reason for cancelling (shown to students)</label>
        <textarea class="form-textarea" id="event-cancel-reason" name="cancellation_reason" maxlength="300" placeholder="e.g. The speaker is unwell"></textarea>
        <span class="form-error" data-error-for="cancellation_reason" hidden></span>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-danger" type="submit" form="cancel-event-form">Cancel event</button>',
    onClose: () => reasonFormWaiter.cancel(),
  });
  const reasonForm = modalElement.querySelector('#cancel-event-form');
  const reasonFormWaiter = createFormSubmissionWaiter(reasonForm);

  while (true) {
    // Input: Write reason of Cancellation
    const reasonValues = await reasonFormWaiter.nextSubmission();
    if (reasonValues === null) return;
    const reasonError = validateCancellationReason(reasonValues.cancellation_reason, 5);
    showFieldErrors(reasonForm, { cancellation_reason: reasonError });
    if (reasonError) continue;

    // Decision: Confirm Cancel?
    const isCancelConfirmed = await confirmAction({
      title: 'Confirm cancel?',
      message: `Cancel "${libraryEvent.event_title}"? The ${registeredCount} registered student(s) will see it as cancelled with your reason.`,
      confirmLabel: 'Yes, cancel event', isDanger: true,
    });
    if (!isCancelConfirmed) {
      closeModal();
      return; // No → End
    }

    try {
      // Yes → Delete Selected Event (taken off the schedule, kept as cancelled)
      await cancelSelectedEvent(libraryEvent.id, reasonValues.cancellation_reason);
    } catch (cancelError) {
      showFieldErrors(reasonForm, { cancellation_reason: getErrorMessage(cancelError) });
      continue;
    }
    // Output: Display Event Cancelled → End
    closeModal();
    showToast(`Event cancelled: ${libraryEvent.event_title}.`, 'information');
    viewEventDetailsFlow();
    return;
  }
}

/* ================= Registrations records + check-in (kept from the DFD) ================= */
async function openRegistrationsRecordsModal(libraryEvent) {
  const { modalElement } = openModal({ title: libraryEvent.event_title, isWide: true, bodyHtml: renderLoadingState() });
  const modalBody = modalElement.querySelector('.modal-body');
  let shownRegistrations = [];

  async function renderRecords() {
    const eventRecords = await retrieveEventRegistrationRecords(libraryEvent.id);
    shownRegistrations = eventRecords.registrations.filter((registration) => registration.registration_status === 'registered');
    const canCheckIn = libraryEvent.event_status === 'scheduled';
    modalBody.innerHTML = `
      ${canCheckIn ? `
      <form id="attendance-form" class="input-with-button" style="margin-bottom:1rem">
        <label for="attendance-identifier-input" class="visually-hidden">Student ID for check-in</label>
        <input class="form-input" id="attendance-identifier-input" placeholder="Check in by Student ID" autocapitalize="characters">
        <button class="button button-secondary" type="submit">Check in</button>
        <button class="button button-primary" type="button" id="scan-attendance-button">${icon('scan-line')} Scan QR</button>
      </form>` : ''}
      ${renderEventAndRegistrationsRecords(libraryEvent, eventRecords)}
      ${shownRegistrations.length ? `<div class="cluster" style="margin-top:0.75rem"><button class="button button-ghost button-small" id="export-attendees-button">${icon('download')} Download attendee list (CSV)</button></div>` : ''}`;
    refreshIcons();
  }

  async function checkInAttendee(scannedText) {
    // Scanned card code or typed ID → the linked account's Student ID
    const linkedProfile = await retrieveLinkedUserAccount(scannedText).catch(() => null);
    if (!linkedProfile) return showToast('No account found for that card or ID.', 'error');
    const { data: attendeeName, error } = await supabaseClient.rpc('mark_event_attendance', { p_event_id: libraryEvent.id, p_library_identifier: linkedProfile.library_identifier });
    if (error) return showToast(getErrorMessage(error), 'error');
    showToast(`${attendeeName} checked in.`);
    await renderRecords();
  }

  modalBody.addEventListener('submit', (event) => {
    if (event.target.id !== 'attendance-form') return;
    event.preventDefault();
    const typedIdentifier = modalBody.querySelector('#attendance-identifier-input').value.trim();
    if (typedIdentifier) checkInAttendee(typedIdentifier);
  });
  modalBody.addEventListener('click', (event) => {
    if (event.target.closest('#scan-attendance-button')) openCameraScannerModal({ title: 'Scan library card to check in', onResult: checkInAttendee });
    if (event.target.closest('#export-attendees-button')) {
      const csvRows = [['Name', 'Student ID', 'Email', 'Registered at', 'Attended']];
      for (const registration of shownRegistrations) {
        csvRows.push([registration.profiles.full_name, registration.profiles.library_identifier, registration.profiles.email, registration.registered_at, registration.has_attended ? 'Yes' : 'No']);
      }
      const csvText = csvRows.map((csvRow) => csvRow.map((cellValue) => `"${String(cellValue).replaceAll('"', '""')}"`).join(',')).join('\n');
      const downloadLink = document.createElement('a');
      downloadLink.href = URL.createObjectURL(new Blob([csvText], { type: 'text/csv' }));
      downloadLink.download = `${(libraryEvent.event_code || libraryEvent.event_title).replace(/[^\w]+/g, '-')}-attendees.csv`;
      downloadLink.click();
    }
  });
  await renderRecords();
}

/* ================= Start ================= */
viewEventDetailsFlow();
const urlParameters = new URLSearchParams(window.location.search);
if (urlParameters.get('add')) hostEventFlow();
if (urlParameters.get('event')) {
  const { data: linkedEvent } = await supabaseClient.from('events').select('*').eq('id', urlParameters.get('event')).maybeSingle();
  if (linkedEvent) openRegistrationsRecordsModal(linkedEvent);
}

// Real-time: reload the list when events or registrations change
subscribeToTableChanges({ channelName: 'event-management', tableNames: ['events', 'event_registrations', 'event_feedback'], onChange: viewEventDetailsFlow });

// History tab (Module 6): held / cancelled events and every registration outcome
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadEventHistory({ isStaff: true }), realtimeTables: ['events', 'event_registrations'], showPerson: true });
```

## `pages/staff/event-management.html`

Event Management page. (page body; the build adds the shared `<head>` and layout)

```html
<!-- title: Event Management | layout: application | script: staff/event-management-page.js | extra_scripts: html5qrcode -->
<div class="page-header">
  <div>
    <h2>Events &amp; workshops</h2>
    <p>Host events, view registrations and feedback, edit event details and cancel events.</p>
  </div>
  <button class="button button-primary" id="host-event-button"><i data-lucide="calendar-plus"></i> Host event</button>
</div>

<div class="tab-list" role="tablist" aria-label="Sections" id="module-tabs">
  <button class="tab-button" role="tab" id="main-tab" aria-controls="main-panel" aria-selected="true" data-tab-key="main">Events</button>
  <button class="tab-button" role="tab" id="module-history-tab" aria-controls="module-history-panel" aria-selected="false" tabindex="-1" data-tab-key="module-history"><i data-lucide="history"></i> History</button>
</div>

<section id="main-panel" role="tabpanel" aria-labelledby="main-tab">
<!-- 6.2 Staff: View Event Details (events list & registrations records) -->
<section class="card" style="margin-bottom:1rem">
  <form id="staff-event-search-form" class="input-with-button" novalidate>
    <label for="staff-event-search-input" class="visually-hidden">Search events</label>
    <input class="form-input" id="staff-event-search-input" name="search_text" placeholder="Search by title, event ID, speaker or venue">
    <button class="button button-primary" type="submit"><i data-lucide="search"></i> Search</button>
  </form>
  <div id="staff-searched-event-container" aria-live="polite" style="margin-top:1rem"></div>
</section>

<section class="card">
  <div class="filter-bar">
    <h3 style="margin:0">Events list &amp; registrations</h3>
    <label for="event-time-filter" class="visually-hidden">Which events</label>
    <select class="form-select" id="event-time-filter">
      <option value="upcoming">Upcoming</option><option value="past">Past</option><option value="all">All</option>
    </select>
  </div>
  <div class="table-wrapper" id="staff-events-container" aria-live="polite"></div>
</section>
</section>

<!-- History tab: past activity of this module, read live from Supabase (js/core/history-view.js) -->
<section id="module-history-panel" role="tabpanel" aria-labelledby="module-history-tab" hidden>
  <div class="card">
    <div class="card-header"><h2 id="module-history-heading">History</h2></div>
    <p class="text-muted" style="margin-top:0">Events that were held or cancelled, and every student’s attended, missed or cancelled registration.</p>
    <div id="module-history-container"></div>
  </div>
</section>
```

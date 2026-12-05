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

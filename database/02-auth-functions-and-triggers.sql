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
  foreach table_name in array array['profiles','books','acquisition_requests','item_error_reports','reservations','fines','payment_requests','facilities','facility_bookings','events']
  loop
    execute format('drop trigger if exists set_%s_updated_at on public.%I', table_name, table_name);
    execute format('create trigger set_%s_updated_at before update on public.%I for each row execute function public.set_updated_at()', table_name, table_name);
  end loop;
end $$;

-- ---------------------------------------------------------------------
-- on_auth_user_created: the moment someone registers (supabase.auth.signUp),
-- copy all 7 registration fields from the sign-up metadata into public.profiles.
-- Everyone who registers is a STUDENT (staff are promoted with promote-staff-account.sql).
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
    'student'
  );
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
    new.account_status     := old.account_status;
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
-- signed-out visitors. It returns ONLY the email, and only for active accounts.
-- ---------------------------------------------------------------------
create or replace function public.get_login_email(p_library_identifier text)
returns text language sql stable security definer set search_path = '' as $$
  select email from public.profiles
  where library_identifier = upper(trim(p_library_identifier))
    and account_status = 'active'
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

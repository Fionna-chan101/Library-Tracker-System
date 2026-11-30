-- =====================================================================
-- UPGRADE (30 Nov, afternoon): registration is for STUDENTS only; staff are created by an administrator.
-- Run once in Supabase → SQL Editor → New query → paste → Run. Safe to run twice.
-- (Not needed if you run the full upgrade-accounts-and-history.sql, which already includes this.)
-- =====================================================================
begin;

-- 1. Remove staff self-registration (dropping the table also removes its policies and its Realtime entry)
drop function if exists public.is_approved_staff_email(text);
drop table if exists public.approved_staff_emails;
drop function if exists public.check_staff_registration_code(text);
drop table if exists public.staff_registration_settings;

-- 2. The sign-up trigger: everyone who registers is a student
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

-- 3. add_staff_member(): run in the SQL Editor after "Add user" (README section 5)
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
revoke execute on function public.add_staff_member(text, text, text, text) from public, anon, authenticated;
revoke execute on function public.handle_new_auth_user() from public, anon, authenticated;

commit;

-- Tell Supabase (PostgREST) to forget the removed functions now
notify pgrst, 'reload schema';

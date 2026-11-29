-- =====================================================================
-- Make an account a STAFF account (run in Supabase → SQL Editor).
--
-- The account must already exist in Authentication → Users, created either by
-- registering in the app, or with Authentication → Users → Add user → Create new user
-- (tick "Auto Confirm User"). The password is the one chosen there — this script never touches it.
--
-- This uses an UPSERT on public.profiles:
--   • profile row exists      → it is updated to staff
--   • profile row is missing  → it is created as staff
--   • no account has that email → the script stops with a clear error (it never changes 0 rows silently)
--
-- Edit the three values below, then click Run.
-- =====================================================================
do $$
declare
  staff_email      text := 'staff-email@example.com';   -- ← email of the account in Authentication → Users
  staff_identifier text := 'STF001';                    -- ← Staff ID used to sign in
  staff_full_name  text := 'Nurul Huda Ismail';         -- ← staff member's name
  auth_user_id     uuid;
begin
  select id into auth_user_id from auth.users where lower(email) = lower(trim(staff_email));
  if auth_user_id is null then
    raise exception 'No account with email % in Authentication → Users. Create it first, then run this again.', staff_email;
  end if;

  if exists (select 1 from public.profiles where library_identifier = upper(staff_identifier) and id <> auth_user_id) then
    raise exception 'Staff ID % is already used by another account. Choose a different Staff ID.', upper(staff_identifier);
  end if;

  insert into public.profiles (id, library_identifier, full_name, email, user_role, account_status)
  values (auth_user_id, upper(staff_identifier), staff_full_name, lower(trim(staff_email)), 'staff', 'active')
  on conflict (id) do update
    set library_identifier = excluded.library_identifier,
        full_name          = excluded.full_name,
        user_role          = 'staff',
        account_status     = 'active';

  raise notice 'Done: % (%) is now staff.', staff_full_name, upper(staff_identifier);
end $$;

-- Check the result (user_role should say staff)
select library_identifier, full_name, email, user_role, account_status
from public.profiles
order by created_at desc;

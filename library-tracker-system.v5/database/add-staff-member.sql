-- =====================================================================
-- ADD A NEW STAFF MEMBER (run in Supabase → SQL Editor whenever you need one)
--
-- Step 1 (Dashboard): Authentication → Users → Add user → Create new user
--         Email = the staff member's Gmail, Password = the password they will use,
--         tick "Auto Confirm User" (so no verification email is needed).
-- Step 2 (here):      change the three values below, then click Run.
--
-- add_staff_member() finds that login, gives it the Staff ID and name, and makes it a staff account.
-- It stops with a clear message if the login does not exist yet, the Staff ID is not valid
-- (a letter, then 2–11 letters or digits, e.g. STF003) or the Staff ID is already used.
-- Running it again for the same email simply updates the Staff ID / name.
-- =====================================================================
select public.add_staff_member(
  'new.staff@gmail.com',   -- ← email used in Authentication → Users
  'STF003',                -- ← Staff ID they will sign in with
  'Full Name Here'         -- ← staff member's full name
  -- , '012-345 6789'      -- ← optional phone number (remove the -- at the start of this line to use it)
);

-- Check: the new staff member is listed
select library_identifier as staff_id, full_name, email, user_role, account_status
from public.profiles
where user_role = 'staff'
order by library_identifier;

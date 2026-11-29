# Library Tracker System — Module 1 & 2 complete source (flowcharts 1.1–1.5, 2.1–2.4)

Every file used by Modules 1 and 2, in one document, generated from the project files (so it always matches the zip). Paths are relative to the project root.
Flowchart steps are marked in comments as `Step:`, `Decision -`, `Yes →` / `No →`, `Input:` and `Output:`.

| Flowchart | Where it is implemented |
|---|---|
| 1.1 Staff — Add New User | `js/pages/staff/user-management-page.js` + Edge Function `create-user-account` |
| 1.1 Student — Registration | `js/pages/authentication/register-page.js` + trigger `on_auth_user_created` |
| 1.2 Staff — View User Profile (search loop) | `js/pages/staff/user-management-page.js` |
| 1.2 Student — View profile / Account active? | `js/pages/shared/profile-page.js` |
| 1.3 Staff / Student — Edit profile | `user-management-page.js` / `profile-page.js` + `user-account-service.js` validation |
| 1.4 Staff / Student — Delete account | `user-management-page.js` / `profile-page.js` + Edge Function `delete-user-account` |
| 1.5 Staff / Student — Digital Library Card (clock-in / staff scan) | `js/pages/shared/library-card-page.js` + `get_or_create_library_card_code`, `record_staff_clock_event` |
| 2.1 Staff — Add New Item / Student — Acquisition request | `inventory-page.js` / `requests-and-reports-page.js` |
| 2.2 Staff — Inventory search / Student — Catalog search | `inventory-page.js` / `catalog-page.js` |
| 2.3 Staff — Edit metadata / Student — Report error | `inventory-page.js` / `catalog-page.js` |
| 2.4 Staff — Archive record / Student — Remove from saved list | `inventory-page.js` + `archive_book_record` / `wishlist-page.js` |

---

## `database/02-auth-functions-and-triggers.sql`

```sql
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
  foreach table_name in array array['profiles','books','acquisition_requests','item_error_reports','reservations','fines','facilities','facility_bookings','events']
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
```

## `supabase/functions/create-user-account/index.ts`

```typescript
// =====================================================================
// Edge Function: create-user-account   (Module 1 — flowchart 1.1 Staff "Add New User")
// Runs on Supabase with the service-role key, which a browser must never have.
// The browser handles: Opens User Management → Select Add New User → Enter details → Confirm New Account?
// This function handles the server-side steps below and re-checks every decision.
// =====================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const ALLOWED_ROLES = ['student', 'staff'];

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return jsonResponse(405, { step: 'error', message: 'Use POST.' });

  const supabaseAdminClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Only an active staff member may add users (RBAC check on the server)
  const accessToken = (request.headers.get('Authorization') || '').replace('Bearer ', '');
  const { data: callerData, error: callerError } = await supabaseAdminClient.auth.getUser(accessToken);
  if (callerError || !callerData.user) return jsonResponse(401, { step: 'error', message: 'Please sign in again.' });
  const { data: callerProfile } = await supabaseAdminClient.from('profiles')
    .select('user_role, account_status').eq('id', callerData.user.id).single();
  if (callerProfile?.user_role !== 'staff' || callerProfile?.account_status !== 'active') {
    return jsonResponse(403, { step: 'display_permission_denied', message: 'Permission Denied' });
  }

  // Input: Enter User Name, Email, Password and Role (+ the Student/Staff ID used to sign in)
  const requestBody = await request.json().catch(() => ({}));
  const fullName = String(requestBody.full_name || '').trim();
  const email = String(requestBody.email || '').trim().toLowerCase();
  const password = String(requestBody.password || '');
  const userRole = String(requestBody.user_role || '').trim();
  const libraryIdentifier = String(requestBody.library_identifier || '').trim().toUpperCase();

  // Step: Decision - All Details Valid?
  const validationErrors: Record<string, string> = {};
  if (fullName.length < 3) validationErrors.full_name = 'Enter the full name (at least 3 characters).';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) validationErrors.email = 'Enter a valid email address.';
  if (!(password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password))) {
    validationErrors.password = 'Password needs 8+ characters with upper and lower case letters, a number and a symbol.';
  }
  if (!ALLOWED_ROLES.includes(userRole)) validationErrors.user_role = 'Choose Student or Staff.';
  if (!/^[A-Z][A-Z0-9]{2,11}$/.test(libraryIdentifier)) validationErrors.library_identifier = 'Enter an ID such as S2026001 or STF002.';
  if (!validationErrors.library_identifier) {
    const { count: identifierCount } = await supabaseAdminClient.from('profiles')
      .select('id', { count: 'exact', head: true }).eq('library_identifier', libraryIdentifier);
    if (identifierCount) validationErrors.library_identifier = `ID ${libraryIdentifier} is already used.`;
  }
  if (Object.keys(validationErrors).length) {
    // No → Display Validation Error (the browser loops back to "Enter User Name, Email, Password and Role")
    return jsonResponse(400, { step: 'display_validation_error', message: 'Some details are not valid.', validation_errors: validationErrors });
  }

  // Step: Decision - Email Already Registered?
  const { count: emailCount } = await supabaseAdminClient.from('profiles')
    .select('id', { count: 'exact', head: true }).eq('email', email);
  if (emailCount) {
    // Yes → Display Duplicate Account Message (the browser loops back to the input step)
    return jsonResponse(409, { step: 'display_duplicate_account_message', message: `An account with ${email} already exists.` });
  }

  // Step: Create User Account (confirmed straight away because staff created it)
  const { data: createdUserData, error: createUserError } = await supabaseAdminClient.auth.admin.createUser({
    email, password, email_confirm: true,
    user_metadata: { full_name: fullName, library_identifier: libraryIdentifier }, // on_auth_user_created copies these into public.profiles
  });
  if (createUserError || !createdUserData.user) {
    const isDuplicate = /already (been )?registered|exists/i.test(createUserError?.message || '');
    return jsonResponse(isDuplicate ? 409 : 500, {
      step: isDuplicate ? 'display_duplicate_account_message' : 'error',
      message: isDuplicate ? `An account with ${email} already exists.` : `Could not create the account: ${createUserError?.message}`,
    });
  }

  // Step: Assign Staff or Student Role Permissions
  const { data: createdProfile, error: assignRoleError } = await supabaseAdminClient.from('profiles')
    .update({ user_role: userRole, full_name: fullName, library_identifier: libraryIdentifier })
    .eq('id', createdUserData.user.id)
    .select('id, library_identifier, full_name, email, user_role, account_status, created_at')
    .single();
  if (assignRoleError) {
    await supabaseAdminClient.auth.admin.deleteUser(createdUserData.user.id); // undo so no half-made account is left
    return jsonResponse(500, { step: 'error', message: `Could not assign the role: ${assignRoleError.message}` });
  }

  // Output: Display Account Creation Confirmation (shown by the browser)
  return jsonResponse(201, { step: 'display_account_creation_confirmation', message: 'Account created.', profile: createdProfile });
});
```

## `supabase/functions/delete-user-account/index.ts`

```typescript
// =====================================================================
// Edge Function: delete-user-account   (Module 1 — flowchart 1.4 Staff and 1.4 Student)
// Deleting a login needs the service-role key, so it runs here, never in the browser.
// The browser shows "Confirm deletion?" before calling; this function re-checks every other decision.
//
//   Student deleting OWN account (1.4 Student):
//     Check unreturned books or unpaid fines? Yes → "Cannot delete" | No → Account deleted
//   Staff deleting ANOTHER account (1.4 Staff):
//     Is the staff authorized to delete this specific role? (students only) No → "Permission Denied"
//     + the same unreturned-books / unpaid-fines check (added on request) → "Cannot delete"
//     Yes → Account deleted
// Deleting the auth user cascades to public.profiles and every row that belongs to that user.
// =====================================================================
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const ROLES_STAFF_MAY_DELETE = ['student'];

function jsonResponse(status: number, body: Record<string, unknown>) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return jsonResponse(405, { step: 'error', message: 'Use POST.' });

  const supabaseAdminClient = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // Who is asking?
  const accessToken = (request.headers.get('Authorization') || '').replace('Bearer ', '');
  const { data: callerData, error: callerError } = await supabaseAdminClient.auth.getUser(accessToken);
  if (callerError || !callerData.user) return jsonResponse(401, { step: 'error', message: 'Please sign in again.' });
  const { data: callerProfile } = await supabaseAdminClient.from('profiles')
    .select('id, user_role, account_status').eq('id', callerData.user.id).single();
  if (!callerProfile) return jsonResponse(403, { step: 'display_permission_denied', message: 'Permission Denied' });

  const requestBody = await request.json().catch(() => ({}));
  const targetUserId = String(requestBody.user_id || callerProfile.id);
  const isDeletingOwnAccount = targetUserId === callerProfile.id;

  // Step: Retrieve preferred delete User Profile
  const { data: targetProfile } = await supabaseAdminClient.from('profiles')
    .select('id, full_name, library_identifier, user_role').eq('id', targetUserId).single();
  if (!targetProfile) return jsonResponse(404, { step: 'error', message: 'Account not found.' });

  if (!isDeletingOwnAccount || callerProfile.user_role === 'staff') {
    // Staff path — Decision: Is the staff authorized to delete this specific role?
    const isStaffAuthorized = callerProfile.user_role === 'staff' && callerProfile.account_status === 'active'
      && !isDeletingOwnAccount && ROLES_STAFF_MAY_DELETE.includes(targetProfile.user_role);
    if (!isStaffAuthorized) {
      // No → Display "Permission Denied" (the browser returns to "Select delete account")
      return jsonResponse(403, { step: 'display_permission_denied', message: 'Permission Denied' });
    }
  }

  // Step: Decision - Check unreturned books or unpaid fines?
  const [{ count: unreturnedBookCount }, { count: unpaidFineCount }] = await Promise.all([
    supabaseAdminClient.from('borrowings').select('id', { count: 'exact', head: true }).eq('user_id', targetUserId).eq('borrowing_status', 'borrowed'),
    supabaseAdminClient.from('fines').select('id', { count: 'exact', head: true }).eq('user_id', targetUserId).eq('fine_status', 'unpaid'),
  ]);
  if ((unreturnedBookCount || 0) > 0 || (unpaidFineCount || 0) > 0) {
    // Yes → Display "Cannot delete" (the browser returns to "Select delete account")
    return jsonResponse(409, {
      step: 'display_cannot_delete', message: 'Cannot delete',
      unreturned_book_count: unreturnedBookCount || 0, unpaid_fine_count: unpaidFineCount || 0,
    });
  }

  // Step: Account deleted
  const { error: deleteError } = await supabaseAdminClient.auth.admin.deleteUser(targetUserId);
  if (deleteError) return jsonResponse(500, { step: 'error', message: `Could not delete the account: ${deleteError.message}` });

  // Output: Display "Account Deleted" (a student is also logged out by the browser)
  return jsonResponse(200, { step: 'display_account_deleted', message: 'Account Deleted', deleted_profile: targetProfile });
});
```

## `config/supabase-config.js`

```javascript
/**
 * Supabase connection settings.
 * The publishable key is safe to use in the browser — data is protected
 * by the Row Level Security (RLS) policies in the database, not by hiding this key.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const SUPABASE_URL = 'https://iokvwmgnebosmohhpywu.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Ux_UWJ51I52AciGT41tjQQ_d3mh_POx';

// One shared client for the whole app (keeps the login session in localStorage)
export const supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

// Google Books API (no key needed for light use)
export const GOOGLE_BOOKS_API_URL = 'https://www.googleapis.com/books/v1/volumes';

export const APPLICATION_NAME = 'Library Tracker System';
export const LIBRARY_TIME_ZONE = 'Asia/Kuala_Lumpur';
```

## `js/core/authentication-service.js`

```javascript
/**
 * Authentication & Role-Based Access Control (RBAC).
 * Login uses ONLY Student/Staff ID + password: the database function get_login_email
 * returns the email for that ID, then we sign in with Supabase Auth (email + password).
 */
import { supabaseClient } from '../../config/supabase-config.js';

export const USER_ROLES = { student: 'student', staff: 'staff' };

/** Where each role lands after signing in. Paths are relative to /pages/<folder>/ pages. */
export const DASHBOARD_PATH_BY_ROLE = {
  student: '../student/dashboard.html',
  staff: '../staff/dashboard.html',
};
export const LOGIN_PAGE_PATH = '../authentication/login.html';

/* ---------------- Password & input validation ---------------- */

export const PASSWORD_RULES = [
  { ruleKey: 'length', description: 'At least 8 characters', test: (password) => password.length >= 8 },
  { ruleKey: 'uppercase', description: 'One uppercase letter (A–Z)', test: (password) => /[A-Z]/.test(password) },
  { ruleKey: 'lowercase', description: 'One lowercase letter (a–z)', test: (password) => /[a-z]/.test(password) },
  { ruleKey: 'number', description: 'One number (0–9)', test: (password) => /\d/.test(password) },
  { ruleKey: 'symbol', description: 'One symbol (e.g. ! @ # $)', test: (password) => /[^A-Za-z0-9]/.test(password) },
];

export function isStrongPassword(password) {
  return PASSWORD_RULES.every((passwordRule) => passwordRule.test(password));
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/** Phone: 9–15 digits; spaces, dashes and a leading + are allowed (e.g. 012-345 6789) */
export function isValidPhoneNumber(phoneNumber) {
  const digitsOnly = String(phoneNumber).replace(/[\s-]/g, '');
  return /^\+?\d{9,15}$/.test(digitsOnly);
}

/** Student IDs: a letter followed by 6–10 digits, e.g. S2026001 */
export function isValidStudentIdentifier(libraryIdentifier) {
  return /^[A-Z][0-9]{6,10}$/.test(String(libraryIdentifier).toUpperCase());
}

/** Live checklist under a password field (ticks rules as the user types). */
export function attachPasswordStrengthChecklist(passwordInput, checklistElement) {
  checklistElement.innerHTML = PASSWORD_RULES
    .map((passwordRule) => `<li data-rule-key="${passwordRule.ruleKey}">${passwordRule.description}</li>`).join('');
  passwordInput.addEventListener('input', () => {
    PASSWORD_RULES.forEach((passwordRule) => {
      checklistElement.querySelector(`[data-rule-key="${passwordRule.ruleKey}"]`)
        .classList.toggle('is-met', passwordRule.test(passwordInput.value));
    });
  });
}

/** Show / hide password button (masked by default). */
export function attachPasswordVisibilityToggle(passwordInput, toggleButton) {
  toggleButton.addEventListener('click', () => {
    const isCurrentlyHidden = passwordInput.type === 'password';
    passwordInput.type = isCurrentlyHidden ? 'text' : 'password';
    toggleButton.setAttribute('aria-label', isCurrentlyHidden ? 'Hide password' : 'Show password');
    toggleButton.setAttribute('aria-pressed', String(isCurrentlyHidden));
    toggleButton.innerHTML = `<i data-lucide="${isCurrentlyHidden ? 'eye-off' : 'eye'}"></i>`;
    window.lucide?.createIcons();
  });
}

/* ---------------- Sign in / sign up / sign out ---------------- */

/** Custom error so the login page can offer "Resend verification email". */
export class EmailNotConfirmedError extends Error {
  constructor(accountEmail) {
    super('Please verify your university email first. Open the link we emailed you, then sign in.');
    this.accountEmail = accountEmail;
  }
}

/**
 * Sign in with ONLY a Student/Staff ID + password.
 * Supabase Auth needs an email, so the SECURITY DEFINER function get_login_email
 * returns the email for that ID (it can read public.profiles even though RLS hides it from signed-out visitors).
 * The user's role is then read from their profile.
 */
export async function signInWithLibraryIdentifier({ libraryIdentifier, password }) {
  // 1. Look up the email that belongs to this ID (null when there is no active account)
  const { data: accountEmail, error: lookupError } = await supabaseClient.rpc('get_login_email', {
    p_library_identifier: libraryIdentifier,
  });
  if (lookupError) throw lookupError;
  if (!accountEmail) throw new Error("We couldn't find an active account with that ID. Check your Student/Staff ID.");

  // 2. Sign in with Supabase Auth (email + password)
  const { error: signInError } = await supabaseClient.auth.signInWithPassword({ email: accountEmail, password });
  if (signInError) {
    if (/Email not confirmed/i.test(signInError.message)) throw new EmailNotConfirmedError(accountEmail);
    if (/Invalid login credentials/i.test(signInError.message)) throw new Error('Incorrect password. Please try again.');
    throw signInError;
  }

  // 3. Load the profile; its user_role decides which dashboard to open
  return getCurrentUserProfile();
}

/** Send the sign-up verification email again (uses your custom SMTP if configured). */
export async function resendVerificationEmail(accountEmail) {
  const loginPageUrl = new URL('../authentication/login.html', window.location.href).href;
  const { error } = await supabaseClient.auth.resend({ type: 'signup', email: accountEmail, options: { emailRedirectTo: loginPageUrl } });
  if (error) throw error;
}

/** Flowchart 1.1 Student, part of "Registration Details Valid?": is this Student ID still free? */
export async function isLibraryIdentifierAvailable(libraryIdentifier) {
  const { data, error } = await supabaseClient.rpc('is_library_identifier_available', { p_library_identifier: libraryIdentifier.toUpperCase() });
  if (error) throw error;
  return data;
}

/** Flowchart 1.1 Student decision: "Email Already Registered?" */
export async function isEmailAlreadyRegistered(email) {
  const { data: isEmailAvailable, error } = await supabaseClient.rpc('is_email_available', { p_email: email.toLowerCase() });
  if (error) throw error;
  return !isEmailAvailable;
}

/**
 * Flowchart 1.1 Student: "Create User Account" → "Assign Student or Staff Role Permissions".
 * supabase.auth.signUp stores the 7 fields as user metadata; the trigger on_auth_user_created copies them
 * into public.profiles at once and assigns the STUDENT role. With "Confirm email" ON the student must
 * click the verification link before signing in.
 * Returns { isEmailAlreadyRegistered } when Supabase reports the email is taken, otherwise { needsEmailConfirmation }.
 */
export async function createStudentUserAccount(registrationDetails) {
  const loginPageUrl = new URL('../authentication/login.html?verified=1', window.location.href).href;
  const { data, error } = await supabaseClient.auth.signUp({
    email: registrationDetails.email.toLowerCase(),
    password: registrationDetails.password,
    options: {
      emailRedirectTo: loginPageUrl, // where the verification link sends the student
      data: {
        library_identifier: registrationDetails.libraryIdentifier.toUpperCase(),
        full_name: registrationDetails.fullName,
        phone_number: registrationDetails.phoneNumber,
        faculty: registrationDetails.faculty,
        programme: registrationDetails.programme,
        year_of_study: registrationDetails.yearOfStudy,
      },
    },
  });
  if (error) {
    if (error.status === 429 || /rate limit/i.test(error.message)) {
      throw new Error('The verification email could not be sent because the hourly email limit was reached, so the account was not created. '
        + 'Please try again later. (Admin: connect a custom SMTP provider — see README section 3.)');
    }
    if (/already registered/i.test(error.message)) return { isEmailAlreadyRegistered: true };
    if (/sending confirmation email|smtp/i.test(error.message)) {
      throw new Error('The verification email could not be sent. Please try again later. (Admin: check the SMTP settings in Supabase.)');
    }
    throw error;
  }
  // Supabase returns a user with no identities when the email is already registered
  if (data.user && data.user.identities?.length === 0) return { isEmailAlreadyRegistered: true };
  return { isEmailAlreadyRegistered: false, needsEmailConfirmation: !data.session };
}

/** Send a password-reset email. Accepts an email address or a Student/Staff ID. */
export async function sendPasswordResetEmail({ emailOrIdentifier }) {
  let accountEmail = emailOrIdentifier;
  if (!isValidEmail(emailOrIdentifier)) {
    const { data, error } = await supabaseClient.rpc('get_login_email', { p_library_identifier: emailOrIdentifier });
    if (error) throw error;
    accountEmail = data;
  }
  // For privacy we report success even when no account matches
  if (!accountEmail) return;
  const resetPageUrl = new URL('../authentication/reset-password.html', window.location.href).href;
  const { error } = await supabaseClient.auth.resetPasswordForEmail(accountEmail, { redirectTo: resetPageUrl });
  if (error) throw error;
}

export async function updateCurrentUserPassword(newPassword) {
  const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
  if (error) throw error;
}

export async function signOutCurrentUser() {
  await supabaseClient.auth.signOut();
  window.location.href = new URL(LOGIN_PAGE_PATH, window.location.href).href;
}

/* ---------------- Current user & RBAC ---------------- */

/** Returns the signed-in user's profile (with student details), or null when signed out. */
export async function getCurrentUserProfile() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) return null;

  const { data: userProfile, error } = await supabaseClient
    .from('profiles')
    .select('*')
    .eq('id', session.user.id)
    .single();
  if (error) throw error;
  return userProfile;
}

/**
 * RBAC guard — call at the top of every protected page.
 * Redirects to login when signed out, or to the user's own dashboard when the role is not allowed.
 * NOTE: this only protects the UI. The real protection is RLS in the database.
 */
export async function requireAuthenticatedRole(allowedRoles = [USER_ROLES.student, USER_ROLES.staff], { allowInactiveAccount = false } = {}) {
  let userProfile = null;
  try {
    userProfile = await getCurrentUserProfile();
  } catch (profileError) {
    console.error('Could not load profile', profileError);
  }

  if (!userProfile) {
    const returnPath = encodeURIComponent(window.location.pathname);
    window.location.replace(new URL(`${LOGIN_PAGE_PATH}?return_to=${returnPath}`, window.location.href).href);
    return new Promise(() => {}); // stop the page script while redirecting
  }

  // Flowchart 1.2 Student shows a warning banner for inactive accounts on the profile page, so that page opts in
  if (userProfile.account_status !== 'active' && !allowInactiveAccount) {
    await supabaseClient.auth.signOut();
    window.location.replace(new URL(`${LOGIN_PAGE_PATH}?account_status=${userProfile.account_status}`, window.location.href).href);
    return new Promise(() => {});
  }

  if (!allowedRoles.includes(userProfile.user_role)) {
    window.location.replace(new URL(DASHBOARD_PATH_BY_ROLE[userProfile.user_role], window.location.href).href);
    return new Promise(() => {});
  }
  return userProfile;
}

export function isStaffProfile(userProfile) {
  return userProfile?.user_role === USER_ROLES.staff;
}
```

## `js/core/user-account-service.js`

```javascript
/**
 * Module 1 — calls the Edge Functions that need the service-role key:
 *   create-user-account  (flowchart 1.1 Staff "Add New User")
 *   delete-user-account  (flowchart 1.4 Staff and Student "Delete account")
 * Each response carries a `step` naming the flowchart output to display, e.g.
 * "display_validation_error", "display_duplicate_account_message", "display_permission_denied",
 * "display_cannot_delete", "display_account_creation_confirmation", "display_account_deleted".
 */
import { supabaseClient } from '../../config/supabase-config.js';

/** Call an Edge Function and always return { isSuccessful, step, message, ...data } (never throws). */
async function invokeEdgeFunction(functionName, requestBody) {
  const { data, error } = await supabaseClient.functions.invoke(functionName, { body: requestBody });
  if (!error) return { isSuccessful: true, ...data };

  // Non-2xx responses: read the JSON body the function sent back
  let errorBody = null;
  try { errorBody = await error.context?.json(); } catch { /* not JSON */ }
  return {
    isSuccessful: false,
    step: errorBody?.step || 'error',
    message: errorBody?.message || 'The server could not complete this request. Please try again.',
    ...errorBody,
  };
}

/** Flowchart 1.1 Staff: Create User Account → Assign Staff or Student Role Permissions */
export function createUserAccount({ fullName, email, password, userRole, libraryIdentifier }) {
  return invokeEdgeFunction('create-user-account', {
    full_name: fullName, email, password, user_role: userRole, library_identifier: libraryIdentifier,
  });
}

/** Flowchart 1.4: Account deleted (the function re-checks permission and unreturned books / unpaid fines) */
export function deleteUserAccount(userId) {
  return invokeEdgeFunction('delete-user-account', { user_id: userId });
}

/** Flowchart 1.4 decision: Check unreturned books or unpaid fines? */
export async function checkUnreturnedBooksOrUnpaidFines(userId) {
  const { data, error } = await supabaseClient.rpc('check_unreturned_books_or_unpaid_fines', { p_user_id: userId });
  if (error) throw error;
  return data; // { unreturned_book_count, unpaid_fine_count, unpaid_fine_total, has_unreturned_books_or_unpaid_fines }
}

/** Shared profile validation for flowchart 1.3 "All details valid?" (staff and student edit). */
export function validateProfileDetails(profileDetails, { isStudentProfile }) {
  const validationErrors = {};
  if (!profileDetails.full_name || profileDetails.full_name.trim().length < 3) validationErrors.full_name = 'Enter the full name (at least 3 characters).';
  if (profileDetails.phone_number && !/^\+?\d{9,15}$/.test(profileDetails.phone_number.replace(/[\s-]/g, ''))) {
    validationErrors.phone_number = 'Enter a valid phone number, e.g. 012-345 6789.';
  }
  if ('library_identifier' in profileDetails && !/^[A-Z][A-Z0-9]{2,11}$/.test(String(profileDetails.library_identifier).toUpperCase())) {
    validationErrors.library_identifier = 'Enter an ID such as S2026001 or STF002.';
  }
  if (isStudentProfile) {
    if (!profileDetails.faculty) validationErrors.faculty = 'Enter the faculty.';
    if (!profileDetails.programme || profileDetails.programme.trim().length < 3) validationErrors.programme = 'Enter the programme.';
    const yearOfStudy = Number(profileDetails.year_of_study);
    if (!Number.isInteger(yearOfStudy) || yearOfStudy < 1 || yearOfStudy > 7) validationErrors.year_of_study = 'Choose a year of study between 1 and 7.';
  }
  return validationErrors;
}

/** Show (or clear) validation messages next to fields that use data-error-for="<field name>". */
export function showFieldValidationErrors(formElement, validationErrors) {
  formElement.querySelectorAll('[data-error-for]').forEach((errorElement) => {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
    formElement.querySelector(`[name="${errorElement.dataset.errorFor}"]`)?.setAttribute('aria-invalid', String(Boolean(message)));
  });
  const firstInvalidFieldName = Object.keys(validationErrors)[0];
  if (firstInvalidFieldName) formElement.querySelector(`[name="${firstInvalidFieldName}"]`)?.focus();
}
```

## `js/core/qr-code-helpers.js`

```javascript
/**
 * QR helpers for the digital library card (flowchart 1.5) and staff desk scanning.
 * html5-qrcode is loaded in the page <head> of pages that scan.
 *
 * QR text format: "LTS|<library_card_code>"  e.g. "LTS|LC-4F9A1C2B7D3E8A10"
 * The card code is stored in public.profiles.library_card_code ("Associate QR Code with User Profile").
 * Staff can also type a Student/Staff ID instead of scanning.
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { openModal, showToast } from './user-interface-helpers.js';

const QR_CODE_PREFIX = 'LTS';

/** Text placed inside the QR code for a library card */
export function buildLibraryCardQrText(libraryCardCode) {
  return `${QR_CODE_PREFIX}|${libraryCardCode}`;
}

/**
 * Read scanned or typed text. Returns { libraryCardCode } for a card QR, or { libraryIdentifier } for a typed ID.
 * (Older cards used "LTS|<ID>|<time>"; those are read as an ID.)
 */
export function parseLibraryCardQrText(scannedText) {
  const textParts = String(scannedText || '').trim().split('|');
  if (textParts[0] === QR_CODE_PREFIX && textParts[1]) {
    const scannedValue = textParts[1].toUpperCase();
    return scannedValue.startsWith('LC-') ? { libraryCardCode: scannedValue } : { libraryIdentifier: scannedValue };
  }
  return { libraryIdentifier: textParts[0].toUpperCase() };
}

/**
 * Flowchart 1.5 (Student chart, staff side): Staff Scans QR Code? Yes → Retrieve Linked User Account.
 * Returns the linked profile, or null when no account matches. Staff can read every profile (RLS).
 */
export async function retrieveLinkedUserAccount(scannedText) {
  const { libraryCardCode, libraryIdentifier } = parseLibraryCardQrText(scannedText);
  let profileQuery = supabaseClient.from('profiles').select('*');
  profileQuery = libraryCardCode ? profileQuery.eq('library_card_code', libraryCardCode) : profileQuery.eq('library_identifier', libraryIdentifier);
  const { data: linkedProfile, error } = await profileQuery.maybeSingle();
  if (error) throw error;
  return linkedProfile;
}

/**
 * Start the camera scanner inside the element with id `scannerElementId`.
 * Calls onScan(decodedText) once per new code. Returns an async stop() function.
 */
export async function startQrScanner(scannerElementId, onScan) {
  if (!window.Html5Qrcode) throw new Error('The QR scanner library has not loaded. Check your internet connection.');
  const qrScanner = new window.Html5Qrcode(scannerElementId);
  let lastScannedText = '';
  let lastScanTime = 0;

  await qrScanner.start(
    { facingMode: 'environment' }, // back camera on phones
    { fps: 10, qrbox: { width: 220, height: 220 } },
    (decodedText) => {
      // ignore the same code repeated within 3 seconds
      if (decodedText === lastScannedText && Date.now() - lastScanTime < 3000) return;
      lastScannedText = decodedText;
      lastScanTime = Date.now();
      onScan(decodedText);
    },
    () => {}, // "no QR found in this frame" — ignore
  );

  return async function stopQrScanner() {
    try { await qrScanner.stop(); qrScanner.clear(); } catch { /* already stopped */ }
  };
}

/**
 * Open a modal with the camera. Calls onResult(decodedText) for the first code read, then closes.
 * Works for library-card QR codes and for book barcodes.
 */
export function openCameraScannerModal({ title = 'Scan code', onResult }) {
  let stopScanner = null;
  const { closeModal } = openModal({
    title,
    bodyHtml: '<div id="modal-qr-scanner-area" class="qr-scanner-area" aria-label="Camera preview"></div><p class="form-help" style="margin-top:0.75rem;text-align:center">Hold the code steady inside the square.</p>',
    onClose: () => stopScanner?.(),
  });
  startQrScanner('modal-qr-scanner-area', (decodedText) => {
    onResult(decodedText);
    closeModal();
  }).then((stopFunction) => { stopScanner = stopFunction; })
    .catch((cameraError) => {
      closeModal();
      showToast(cameraError?.message || 'Could not open the camera. Please type the code instead.', 'error');
    });
}
```

## `js/core/catalog-helpers.js`

```javascript
/**
 * Catalog helpers shared by the catalog, wishlist and inventory pages.
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { escapeHtml } from './user-interface-helpers.js';

/** Fields we load for a book card / detail view (copies included for availability). */
export const BOOK_FIELDS_WITH_COPIES =
  'id, isbn, title, authors, publisher, published_year, category, description, cover_image_url, page_count, shelf_location, book_status, book_items(id, item_barcode, item_status, item_condition)';

/** Count copies by status → { totalCopies, availableCopies, borrowedCopies, holdCopies } */
export function getAvailabilitySummary(bookItems = []) {
  const circulatingItems = bookItems.filter((bookItem) => bookItem.item_status !== 'archived');
  return {
    totalCopies: circulatingItems.length,
    availableCopies: circulatingItems.filter((bookItem) => bookItem.item_status === 'available').length,
    borrowedCopies: circulatingItems.filter((bookItem) => bookItem.item_status === 'borrowed').length,
    holdCopies: circulatingItems.filter((bookItem) => bookItem.item_status === 'on_hold').length,
  };
}

export function renderAvailabilityBadge(bookItems) {
  const { totalCopies, availableCopies } = getAvailabilitySummary(bookItems);
  if (!totalCopies) return '<span class="status-badge is-neutral">No copies</span>';
  if (availableCopies) return `<span class="status-badge is-success">${availableCopies} of ${totalCopies} available</span>`;
  return '<span class="status-badge is-warning">All on loan</span>';
}

/** Cover image with a text fallback if the image fails to load. */
export function renderBookCover(book) {
  const placeholderHtml = `<span class="book-cover-placeholder">${escapeHtml(book.title)}</span>`;
  if (!book.cover_image_url) return placeholderHtml;
  return `<img src="${escapeHtml(book.cover_image_url)}" alt="Cover of ${escapeHtml(book.title)}" loading="lazy"
            onerror="this.outerHTML='<span class=&quot;book-cover-placeholder&quot;>Cover unavailable</span>'">`;
}

/** Remove characters that would break a PostgREST .or() filter. */
export function cleanSearchText(searchText) {
  return String(searchText || '').replace(/[,()*%\\]/g, ' ').trim();
}

/** Ids of books in the signed-in user's wishlist (as a Set). */
export async function fetchWishlistBookIds(userId) {
  const { data } = await supabaseClient.from('wishlist_items').select('book_id').eq('user_id', userId);
  return new Set((data || []).map((wishlistItem) => wishlistItem.book_id));
}

export async function addBookToWishlist(userId, bookId) {
  const { error } = await supabaseClient.from('wishlist_items').insert({ user_id: userId, book_id: bookId });
  if (error && !/duplicate/i.test(error.message)) throw error;
}

export async function removeBookFromWishlist(userId, bookId) {
  const { error } = await supabaseClient.from('wishlist_items').delete().eq('user_id', userId).eq('book_id', bookId);
  if (error) throw error;
}

export const ERROR_REPORT_CATEGORIES = {
  wrong_information: 'Wrong book information',
  missing_item: 'Book missing from shelf',
  damaged_item: 'Damaged copy',
  wrong_shelf: 'Book on the wrong shelf',
  other: 'Something else',
};
```

## `js/core/google-books-service.js`

```javascript
/**
 * Google Books API — fetch book details automatically from an ISBN.
 * Docs: https://developers.google.com/books/docs/v1/using
 */
import { GOOGLE_BOOKS_API_URL } from '../../config/supabase-config.js';

/** Keep only digits and X, e.g. "978-0-13-235088-4" → "9780132350884" */
export function normaliseIsbn(isbnText) {
  return String(isbnText || '').toUpperCase().replace(/[^0-9X]/g, '');
}

export function isValidIsbn(isbnText) {
  const isbn = normaliseIsbn(isbnText);
  return isbn.length === 10 || isbn.length === 13;
}

/**
 * Returns book metadata in the same shape as our `books` table, or null when not found.
 */
export async function fetchBookMetadataByIsbn(isbnText) {
  const isbn = normaliseIsbn(isbnText);
  if (!isValidIsbn(isbn)) throw new Error('Please enter a valid 10- or 13-digit ISBN.');

  const response = await fetch(`${GOOGLE_BOOKS_API_URL}?q=isbn:${isbn}&maxResults=1`);
  if (!response.ok) throw new Error('Google Books is not responding right now. Please try again or fill in the details by hand.');
  const searchResult = await response.json();
  const volumeInformation = searchResult.items?.[0]?.volumeInfo;
  if (!volumeInformation) return null;

  // Prefer the larger thumbnail and force https
  const coverImageUrl = (volumeInformation.imageLinks?.thumbnail || volumeInformation.imageLinks?.smallThumbnail || '')
    .replace('http://', 'https://').replace('&edge=curl', '');

  return {
    isbn,
    title: [volumeInformation.title, volumeInformation.subtitle].filter(Boolean).join(': '),
    authors: (volumeInformation.authors || []).join(', '),
    publisher: volumeInformation.publisher || '',
    published_year: (volumeInformation.publishedDate || '').slice(0, 4),
    category: (volumeInformation.categories || [])[0] || '',
    description: volumeInformation.description || '',
    page_count: volumeInformation.pageCount || null,
    cover_image_url: coverImageUrl || `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg`,
  };
}
```

## `js/core/realtime-sync.js`

```javascript
/**
 * Real-time sync: re-fetch a page's data whenever one of its Supabase tables changes.
 *
 * Uses Supabase Realtime ("postgres_changes"). The tables are added to the
 * supabase_realtime publication by database/05-realtime.sql.
 * Realtime respects RLS, so a student only receives changes to rows they are allowed to read.
 * For data that depends on other people's rows (room availability, event seat counts),
 * pass fallbackIntervalMilliseconds to also re-fetch on a timer.
 *
 * Usage:
 *   subscribeToTableChanges({ channelName: 'catalog', tableNames: ['books', 'book_items'], onChange: loadBooks });
 */
import { supabaseClient } from '../../config/supabase-config.js';

export function subscribeToTableChanges({ channelName, tableNames, onChange, fallbackIntervalMilliseconds = 0 }) {
  let refreshTimeoutId = null;

  // Many rows can change at once (e.g. a return updates borrowings, book_items and fines) → refresh once
  function scheduleRefresh() {
    clearTimeout(refreshTimeoutId);
    refreshTimeoutId = setTimeout(() => {
      Promise.resolve(onChange()).catch((refreshError) => console.error('Real-time refresh failed', refreshError));
    }, 400);
  }

  const realtimeChannel = supabaseClient.channel(`${channelName}-${Math.random().toString(36).slice(2, 8)}`);
  tableNames.forEach((tableName) => {
    realtimeChannel.on('postgres_changes', { event: '*', schema: 'public', table: tableName }, scheduleRefresh);
  });
  realtimeChannel.subscribe((subscriptionStatus) => {
    if (subscriptionStatus === 'CHANNEL_ERROR' || subscriptionStatus === 'TIMED_OUT') {
      console.warn(`Realtime channel "${channelName}" is ${subscriptionStatus}. Data will refresh when you return to the tab.`);
    }
  });

  // Also refresh when the user comes back to the tab (covers lost connections and sleeping phones)
  const handleVisibilityChange = () => { if (document.visibilityState === 'visible') scheduleRefresh(); };
  document.addEventListener('visibilitychange', handleVisibilityChange);

  const fallbackIntervalId = fallbackIntervalMilliseconds ? setInterval(scheduleRefresh, fallbackIntervalMilliseconds) : null;

  return function unsubscribeFromTableChanges() {
    clearTimeout(refreshTimeoutId);
    if (fallbackIntervalId) clearInterval(fallbackIntervalId);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    supabaseClient.removeChannel(realtimeChannel);
  };
}
```

## `js/core/user-interface-helpers.js`

```javascript
/**
 * Small UI helpers shared by every page:
 * formatting, status badges, toasts, modals, loading buttons and error messages.
 */
import { LIBRARY_TIME_ZONE, supabaseClient } from '../../config/supabase-config.js';

/* ---------------- Text & formatting ---------------- */

/** Escape user-provided text before putting it inside innerHTML (prevents XSS). */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function formatDate(value) {
  if (!value) return '—';
  // Plain "YYYY-MM-DD" dates are treated as calendar dates (no time-zone shift)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  const options = { day: 'numeric', month: 'short', year: 'numeric' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) options.timeZone = LIBRARY_TIME_ZONE;
  return date.toLocaleDateString('en-MY', options);
}

export function formatDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-MY', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: LIBRARY_TIME_ZONE,
  });
}

export function formatTime(value) {
  return new Date(value).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit', timeZone: LIBRARY_TIME_ZONE });
}

export function formatCurrency(amount, currencyCode = 'RM') {
  return `${currencyCode} ${Number(amount || 0).toFixed(2)}`;
}

/** "ready_for_pickup" → "Ready for pickup" */
export function formatStatusLabel(status) {
  if (!status) return '';
  const text = String(status).replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function getInitials(fullName) {
  return String(fullName || '?').trim().split(/\s+/).slice(0, 2).map((namePart) => namePart[0]).join('').toUpperCase();
}

/* ---------------- Dates in library time (Malaysia) ---------------- */

/** Today's date in the library's time zone as "YYYY-MM-DD". */
export function getLibraryTodayDateString(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86400000);
  return date.toLocaleDateString('en-CA', { timeZone: LIBRARY_TIME_ZONE }); // en-CA gives YYYY-MM-DD
}

/** Whole days between two "YYYY-MM-DD" strings (end − start). */
export function getDayDifference(startDateString, endDateString) {
  const startDate = new Date(`${startDateString}T00:00:00Z`);
  const endDate = new Date(`${endDateString}T00:00:00Z`);
  return Math.round((endDate - startDate) / 86400000);
}

/** Convert a library-local date + hour into a real ISO timestamp (Malaysia is UTC+8, no daylight saving). */
export function createLibraryTimestamp(dateString, hour) {
  return new Date(`${dateString}T${String(hour).padStart(2, '0')}:00:00+08:00`).toISOString();
}

/* ---------------- Library policies & fine calculator ---------------- */

let cachedLibraryPolicies = null;

/** Loan / fine / booking rules stored in the library_policies table (read once per page). */
export async function fetchLibraryPolicies() {
  if (cachedLibraryPolicies) return cachedLibraryPolicies;
  const { data, error } = await supabaseClient.from('library_policies').select('*').eq('id', 1).single();
  if (error) throw error;
  cachedLibraryPolicies = data;
  return data;
}

/**
 * Automatic overdue fine (same formula as the database function calculate_overdue_fine):
 * days late × fine per day, capped at the maximum fine per item.
 */
export function calculateOverdueFine(dueDateString, returnDateString, libraryPolicies) {
  const daysLate = Math.max(0, getDayDifference(dueDateString, returnDateString));
  const uncappedAmount = daysLate * Number(libraryPolicies.overdue_fine_per_day);
  const fineAmount = Math.min(uncappedAmount, Number(libraryPolicies.maximum_fine_per_item));
  return { daysLate, fineAmount, isCapped: uncappedAmount > fineAmount };
}

/* ---------------- Status badges ---------------- */

const STATUS_BADGE_VARIANTS = {
  available: 'is-success', active: 'is-success', paid: 'is-success', confirmed: 'is-success', returned: 'is-success',
  registered: 'is-success', fulfilled: 'is-success', resolved: 'is-success', approved: 'is-success', purchased: 'is-success',
  ready_for_pickup: 'is-success', successful: 'is-success', scheduled: 'is-success', attended: 'is-success',
  borrowed: 'is-warning', waiting: 'is-warning', pending: 'is-warning', on_hold: 'is-warning', open: 'is-warning',
  maintenance: 'is-warning', due_soon: 'is-warning', suspended: 'is-warning', partly_booked: 'is-warning',
  overdue: 'is-danger', unpaid: 'is-danger', cancelled: 'is-danger', damaged: 'is-danger', lost: 'is-danger',
  expired: 'is-danger', rejected: 'is-danger', closed: 'is-danger', failed: 'is-danger', full: 'is-danger',
  archived: 'is-neutral', waived: 'is-neutral', completed: 'is-neutral', dismissed: 'is-neutral',
};

export function createStatusBadge(status, labelOverride) {
  const variantClass = STATUS_BADGE_VARIANTS[status] || '';
  return `<span class="status-badge ${variantClass}">${escapeHtml(labelOverride || formatStatusLabel(status))}</span>`;
}

/** Work out the live status of a borrowing (overdue / due soon / borrowed / returned). */
export function getBorrowingDisplayStatus(borrowing) {
  if (borrowing.borrowing_status !== 'borrowed') return borrowing.borrowing_status;
  const daysUntilDue = getDayDifference(getLibraryTodayDateString(), borrowing.due_date);
  if (daysUntilDue < 0) return 'overdue';
  if (daysUntilDue <= 3) return 'due_soon';
  return 'borrowed';
}

/* ---------------- Icons ---------------- */

/** Turn every <i data-lucide="name"> into an SVG icon (Lucide is loaded from the CDN). */
export function refreshIcons() {
  if (window.lucide) window.lucide.createIcons({ attrs: { 'aria-hidden': 'true', 'stroke-width': 2 } });
}

export function icon(iconName) {
  return `<i data-lucide="${iconName}"></i>`;
}

/* ---------------- Toast notifications ---------------- */

function getToastRegion() {
  let toastRegion = document.querySelector('.toast-region');
  if (!toastRegion) {
    toastRegion = document.createElement('div');
    toastRegion.className = 'toast-region';
    toastRegion.setAttribute('role', 'status');
    toastRegion.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastRegion);
  }
  return toastRegion;
}

/** type: 'success' | 'error' | 'warning' | 'information' */
export function showToast(message, type = 'success', durationMilliseconds = 4500) {
  const toastIcons = { success: 'circle-check', error: 'circle-alert', warning: 'triangle-alert', information: 'info' };
  const toastElement = document.createElement('div');
  toastElement.className = `toast is-${type}`;
  toastElement.innerHTML = `${icon(toastIcons[type] || 'info')}<span>${escapeHtml(message)}</span>`;
  getToastRegion().appendChild(toastElement);
  refreshIcons();
  setTimeout(() => toastElement.remove(), durationMilliseconds);
}

/* ---------------- Modal dialog ---------------- */

/**
 * Open an accessible modal. Returns { modalElement, closeModal }.
 * footerHtml is optional; buttons with [data-close-modal] close it.
 */
export function openModal({ title, bodyHtml, footerHtml = '', isWide = false, onClose }) {
  const previouslyFocusedElement = document.activeElement;
  const modalTitleId = `modal-title-${Date.now()}`;
  const backdropElement = document.createElement('div');
  backdropElement.className = 'modal-backdrop';
  backdropElement.innerHTML = `
    <div class="modal-dialog ${isWide ? 'is-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${modalTitleId}">
      <div class="modal-header">
        <h2 id="${modalTitleId}">${escapeHtml(title)}</h2>
        <button type="button" class="icon-button" data-close-modal aria-label="Close dialog">${icon('x')}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>`;

  function closeModal() {
    backdropElement.remove();
    document.removeEventListener('keydown', handleKeydown);
    document.body.style.overflow = '';
    previouslyFocusedElement?.focus?.();
    onClose?.();
  }
  function handleKeydown(event) {
    if (event.key === 'Escape') closeModal();
    // keep Tab focus inside the dialog
    if (event.key === 'Tab') {
      const focusableElements = backdropElement.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) { event.preventDefault(); lastElement.focus(); }
      else if (!event.shiftKey && document.activeElement === lastElement) { event.preventDefault(); firstElement.focus(); }
    }
  }

  backdropElement.addEventListener('click', (event) => {
    if (event.target === backdropElement || event.target.closest('[data-close-modal]')) closeModal();
  });
  document.addEventListener('keydown', handleKeydown);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(backdropElement);
  refreshIcons();

  const firstInput = backdropElement.querySelector('.modal-body input, .modal-body select, .modal-body textarea');
  (firstInput || backdropElement.querySelector('[data-close-modal]')).focus();
  return { modalElement: backdropElement, closeModal };
}

/** Promise-based confirm dialog. Resolves true when the user confirms. */
export function confirmAction({ title = 'Are you sure?', message, confirmLabel = 'Confirm', isDanger = false }) {
  return new Promise((resolve) => {
    let isConfirmed = false;
    const { modalElement, closeModal } = openModal({
      title,
      bodyHtml: `<p>${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="button button-secondary" data-close-modal>Cancel</button>
        <button type="button" class="button ${isDanger ? 'button-danger' : 'button-primary'}" data-confirm-action>${escapeHtml(confirmLabel)}</button>`,
      onClose: () => resolve(isConfirmed),
    });
    modalElement.querySelector('[data-confirm-action]').addEventListener('click', () => { isConfirmed = true; closeModal(); });
  });
}

/* ---------------- Loading & empty states ---------------- */

/** Show a spinner on a button while an async task runs. */
export function setButtonLoading(buttonElement, isLoading, loadingText = 'Please wait…') {
  if (!buttonElement) return;
  if (isLoading) {
    buttonElement.dataset.originalHtml = buttonElement.innerHTML;
    buttonElement.disabled = true;
    buttonElement.setAttribute('aria-busy', 'true');
    buttonElement.innerHTML = `<span class="button-spinner" aria-hidden="true"></span>${escapeHtml(loadingText)}`;
  } else {
    buttonElement.disabled = false;
    buttonElement.removeAttribute('aria-busy');
    if (buttonElement.dataset.originalHtml) buttonElement.innerHTML = buttonElement.dataset.originalHtml;
    refreshIcons();
  }
}

export function renderLoadingState(message = 'Loading…') {
  return `<div class="loading-state" role="status"><span class="button-spinner" aria-hidden="true"></span>${escapeHtml(message)}</div>`;
}

export function renderEmptyState({ iconName = 'inbox', title, message = '', actionHtml = '' }) {
  return `
    <div class="empty-state">
      <div class="empty-state-icon">${icon(iconName)}</div>
      <h3>${escapeHtml(title)}</h3>
      ${message ? `<p>${escapeHtml(message)}</p>` : ''}
      ${actionHtml}
    </div>`;
}

/* ---------------- Errors ---------------- */

/** Turn Supabase / network errors into a friendly sentence. */
export function getErrorMessage(error) {
  const rawMessage = error?.message || String(error || 'Something went wrong.');
  if (/Failed to fetch|NetworkError/i.test(rawMessage)) return 'Cannot reach the server. Please check your internet connection.';
  if (/JWT|not authenticated/i.test(rawMessage)) return 'Your session has expired. Please sign in again.';
  if (/rate limit/i.test(rawMessage)) return 'Too many requests in a short time. Please wait a few minutes and try again.';
  if (/duplicate key/i.test(rawMessage)) return 'That record already exists.';
  if (/row-level security|permission denied/i.test(rawMessage)) return 'You do not have permission to do that.';
  if (/violates foreign key/i.test(rawMessage)) return 'This record is still linked to other records, so it cannot be removed.';
  return rawMessage;
}

/* ---------------- Misc ---------------- */

export function debounce(callback, waitMilliseconds = 300) {
  let timeoutId;
  return (...callbackArguments) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => callback(...callbackArguments), waitMilliseconds);
  };
}

/** Read every named field of a form into a plain object (trimmed strings). */
export function getFormValues(formElement) {
  const formValues = {};
  new FormData(formElement).forEach((value, key) => { formValues[key] = typeof value === 'string' ? value.trim() : value; });
  return formValues;
}

/** Simple tab switching for elements with [role="tab"] + aria-controls. */
export function setupTabs(tabListElement, onTabChange) {
  const tabButtons = [...tabListElement.querySelectorAll('[role="tab"]')];
  function selectTab(selectedButton) {
    tabButtons.forEach((tabButton) => {
      const isSelected = tabButton === selectedButton;
      tabButton.setAttribute('aria-selected', String(isSelected));
      tabButton.tabIndex = isSelected ? 0 : -1;
      const panelElement = document.getElementById(tabButton.getAttribute('aria-controls'));
      if (panelElement) panelElement.hidden = !isSelected;
    });
    onTabChange?.(selectedButton.dataset.tabKey);
  }
  tabButtons.forEach((tabButton, tabIndex) => {
    tabButton.addEventListener('click', () => selectTab(tabButton));
    tabButton.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
      const nextIndex = (tabIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
      tabButtons[nextIndex].focus();
      selectTab(tabButtons[nextIndex]);
    });
  });
  return { selectTab };
}

/* ---------------- <input type="datetime-local"> in library time ---------------- */

/** ISO timestamp → "YYYY-MM-DDTHH:mm" in Malaysia time (for datetime-local inputs) */
export function toLibraryDateTimeInputValue(isoTimestamp) {
  if (!isoTimestamp) return '';
  const localParts = new Date(isoTimestamp).toLocaleString('sv-SE', { timeZone: LIBRARY_TIME_ZONE }); // "2026-11-27 10:00:00"
  return localParts.slice(0, 16).replace(' ', 'T');
}

/** "YYYY-MM-DDTHH:mm" typed in Malaysia time → ISO timestamp */
export function fromLibraryDateTimeInputValue(inputValue) {
  return new Date(`${inputValue}:00+08:00`).toISOString();
}

/** Hour (0–23) of a timestamp in library time */
export function getLibraryHour(isoTimestamp) {
  return Number(new Date(isoTimestamp).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: LIBRARY_TIME_ZONE }));
}

/* ---------------- Flowchart loops: wait for the next form submission ---------------- */

/**
 * Lets a flowchart loop be written as a real while-loop:
 *   const formWaiter = createFormSubmissionWaiter(formElement);
 *   while (true) {
 *     const enteredDetails = await formWaiter.nextSubmission(); // ← input step (parallelogram)
 *     if (enteredDetails === null) break;                        // form closed → End
 *     if (!valid) { showError(); continue; }                     // ← backward arrow to the input step
 *     ...
 *   }
 * nextSubmission() resolves with the form values on submit, or null after cancel().
 */
export function createFormSubmissionWaiter(formElement) {
  let resolvePendingSubmission = null;
  let isCancelled = false;
  formElement.addEventListener('submit', (event) => {
    event.preventDefault();
    if (resolvePendingSubmission) {
      const resolve = resolvePendingSubmission;
      resolvePendingSubmission = null;
      resolve(getFormValues(formElement));
    }
  });
  return {
    nextSubmission() {
      if (isCancelled) return Promise.resolve(null);
      return new Promise((resolve) => { resolvePendingSubmission = resolve; });
    },
    /** Stop waiting for good (e.g. the modal was closed). */
    cancel() {
      isCancelled = true;
      if (resolvePendingSubmission) { resolvePendingSubmission(null); resolvePendingSubmission = null; }
    },
    /** End only the current wait (e.g. a Cancel button on a form that can be opened again). */
    cancelPendingSubmission() {
      if (resolvePendingSubmission) { resolvePendingSubmission(null); resolvePendingSubmission = null; }
    },
  };
}

/** Wait for one of several buttons (e.g. Yes / No of a decision diamond). Resolves with the clicked button's data-answer. */
export function waitForAnswerButton(containerElement) {
  return new Promise((resolve) => {
    containerElement.addEventListener('click', function handleAnswerClick(event) {
      const answerButton = event.target.closest('[data-answer]');
      if (!answerButton) return;
      containerElement.removeEventListener('click', handleAnswerClick);
      resolve(answerButton.dataset.answer);
    });
  });
}
```

## `components/application-shell.js`

```javascript
/**
 * Application shell: builds the sidebar navigation and top bar around a page's
 * <main id="main-content">, using the menu that matches the user's role.
 *
 * Usage (in a page script):
 *   const userProfile = await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'inventory', pageTitle: 'Inventory' });
 */
import { APPLICATION_NAME } from '../config/supabase-config.js';
import { requireAuthenticatedRole, signOutCurrentUser } from '../js/core/authentication-service.js';
import { escapeHtml, getInitials, icon, refreshIcons } from '../js/core/user-interface-helpers.js';

/** Sidebar menu per role, grouped by module. href is relative to /pages/<folder>/ */
const NAVIGATION_BY_ROLE = {
  student: [
    { groupLabel: 'Overview', links: [
      { pageKey: 'dashboard', label: 'Dashboard', iconName: 'layout-dashboard', href: '../student/dashboard.html' },
    ] },
    { groupLabel: 'M1 · My Account', links: [
      { pageKey: 'profile', label: 'My Profile', iconName: 'user-round', href: '../shared/profile.html' },
      { pageKey: 'library-card', label: 'Digital Library Card', iconName: 'qr-code', href: '../shared/library-card.html' },
    ] },
    { groupLabel: 'M2 · Catalog', links: [
      { pageKey: 'catalog', label: 'Catalogue Dashboard', iconName: 'search', href: '../shared/catalog.html' },
      { pageKey: 'wishlist', label: 'Saved List', iconName: 'heart', href: '../student/wishlist.html' },
      { pageKey: 'requests-and-reports', label: 'Requests & Reports', iconName: 'message-square-warning', href: '../student/requests-and-reports.html' },
    ] },
    { groupLabel: 'M3 · Borrowing', links: [
      { pageKey: 'borrowings-and-reservations', label: 'Borrowings & Reservations', iconName: 'book-open-check', href: '../student/borrowings-and-reservations.html' },
    ] },
    { groupLabel: 'M4 · Fines', links: [
      { pageKey: 'fines-and-payments', label: 'Fines & Payments', iconName: 'wallet', href: '../student/fines-and-payments.html' },
    ] },
    { groupLabel: 'M5 · Facilities', links: [
      { pageKey: 'facility-map', label: 'Book a Study Room', iconName: 'map', href: '../shared/facility-map.html' },
    ] },
    { groupLabel: 'M6 · Events', links: [
      { pageKey: 'events', label: 'Events & Workshops', iconName: 'calendar-days', href: '../shared/events.html' },
    ] },
  ],
  staff: [
    { groupLabel: 'Overview', links: [
      { pageKey: 'dashboard', label: 'Staff Dashboard', iconName: 'layout-dashboard', href: '../staff/dashboard.html' },
    ] },
    { groupLabel: 'M1 · Users', links: [
      { pageKey: 'user-management', label: 'User Management', iconName: 'users-round', href: '../staff/user-management.html' },
      { pageKey: 'profile', label: 'My Profile', iconName: 'user-round', href: '../shared/profile.html' },
      { pageKey: 'library-card', label: 'Card & Clock-in', iconName: 'qr-code', href: '../shared/library-card.html' },
    ] },
    { groupLabel: 'M2 · Catalog & Inventory', links: [
      { pageKey: 'inventory', label: 'Catalogue Dashboard', iconName: 'library-big', href: '../staff/inventory.html' },
      { pageKey: 'catalog', label: 'Catalog View', iconName: 'search', href: '../shared/catalog.html' },
      { pageKey: 'requests-and-reports', label: 'Requests & Reports', iconName: 'message-square-warning', href: '../staff/requests-and-reports.html' },
    ] },
    { groupLabel: 'M3 · Circulation', links: [
      { pageKey: 'circulation-desk', label: 'Circulation Desk', iconName: 'arrow-left-right', href: '../staff/circulation-desk.html' },
    ] },
    { groupLabel: 'M4 · Fines', links: [
      { pageKey: 'fines-management', label: 'Fines Management', iconName: 'receipt', href: '../staff/fines-management.html' },
    ] },
    { groupLabel: 'M5 · Facilities', links: [
      { pageKey: 'facility-management', label: 'Facility Management', iconName: 'door-open', href: '../staff/facility-management.html' },
      { pageKey: 'facility-map', label: 'Floor Map', iconName: 'map', href: '../shared/facility-map.html' },
    ] },
    { groupLabel: 'M6 · Events', links: [
      { pageKey: 'event-management', label: 'Event Management', iconName: 'calendar-cog', href: '../staff/event-management.html' },
      { pageKey: 'events', label: 'Event Schedule', iconName: 'calendar-days', href: '../shared/events.html' },
    ] },
  ],
};

function buildSidebarHtml(userProfile, activePageKey) {
  const navigationGroups = NAVIGATION_BY_ROLE[userProfile.user_role] || [];
  const navigationHtml = navigationGroups.map((navigationGroup) => `
    <p class="sidebar-group-label">${escapeHtml(navigationGroup.groupLabel)}</p>
    ${navigationGroup.links.map((navigationLink) => `
      <a class="sidebar-link" href="${navigationLink.href}" ${navigationLink.pageKey === activePageKey ? 'aria-current="page"' : ''}>
        ${icon(navigationLink.iconName)}<span>${escapeHtml(navigationLink.label)}</span>
      </a>`).join('')}
  `).join('');

  return `
    <a class="sidebar-brand" href="../../index.html">
      <img src="../../assets/images/library-logo.png" alt="" width="38" height="38">
      <span class="sidebar-brand-name">Library Tracker<small>${userProfile.user_role === 'staff' ? 'Staff Portal' : 'Student Portal'}</small></span>
    </a>
    <nav class="sidebar-navigation" aria-label="Main navigation">${navigationHtml}</nav>
    <div class="sidebar-footer">
      <button type="button" class="button button-secondary" id="sign-out-button">${icon('log-out')} Sign out</button>
    </div>`;
}

function buildTopbarHtml(userProfile, pageTitle) {
  return `
    <button type="button" class="icon-button sidebar-menu-button" id="sidebar-menu-button"
            aria-label="Open navigation menu" aria-controls="application-sidebar" aria-expanded="false">${icon('menu')}</button>
    <h1 class="topbar-title">${escapeHtml(pageTitle)}</h1>
    <a class="topbar-user" href="../shared/profile.html" aria-label="My profile: ${escapeHtml(userProfile.full_name)}">
      <span class="topbar-user-details">
        <strong>${escapeHtml(userProfile.full_name)}</strong>
        <small>${escapeHtml(userProfile.library_identifier)} · ${userProfile.user_role === 'staff' ? 'Staff' : 'Student'}</small>
      </span>
      <span class="user-avatar" aria-hidden="true">${escapeHtml(getInitials(userProfile.full_name))}</span>
    </a>`;
}

/** Mobile drawer open / close behaviour */
function setupSidebarDrawer(sidebarElement, overlayElement) {
  const menuButton = document.getElementById('sidebar-menu-button');
  const setDrawerOpen = (isOpen) => {
    sidebarElement.classList.toggle('is-open', isOpen);
    overlayElement.classList.toggle('is-visible', isOpen);
    menuButton.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) sidebarElement.querySelector('a, button')?.focus();
  };
  menuButton.addEventListener('click', () => setDrawerOpen(!sidebarElement.classList.contains('is-open')));
  overlayElement.addEventListener('click', () => setDrawerOpen(false));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setDrawerOpen(false); });
}

/**
 * Check the role (RBAC), then draw the shell. Returns the signed-in user's profile.
 */
export async function startProtectedPage({ allowedRoles, activePageKey, pageTitle, allowInactiveAccount = false }) {
  const userProfile = await requireAuthenticatedRole(allowedRoles, { allowInactiveAccount });
  const mainContentElement = document.getElementById('main-content');

  document.title = `${pageTitle} · ${APPLICATION_NAME}`;

  // Build: skip link + sidebar + overlay + main column (top bar + page content)
  const skipLink = document.createElement('a');
  skipLink.className = 'skip-link';
  skipLink.href = '#main-content';
  skipLink.textContent = 'Skip to main content';

  const layoutElement = document.createElement('div');
  layoutElement.className = 'application-layout';
  layoutElement.innerHTML = `
    <aside class="application-sidebar" id="application-sidebar">${buildSidebarHtml(userProfile, activePageKey)}</aside>
    <div class="sidebar-overlay" aria-hidden="true"></div>
    <div class="application-main">
      <header class="application-topbar">${buildTopbarHtml(userProfile, pageTitle)}</header>
    </div>`;

  document.body.prepend(skipLink, layoutElement);
  layoutElement.querySelector('.application-main').appendChild(mainContentElement);
  mainContentElement.tabIndex = -1;
  mainContentElement.hidden = false;

  setupSidebarDrawer(layoutElement.querySelector('.application-sidebar'), layoutElement.querySelector('.sidebar-overlay'));
  document.getElementById('sign-out-button').addEventListener('click', signOutCurrentUser);
  refreshIcons();
  return userProfile;
}
```

## `js/pages/authentication/register-page.js`

```javascript
/**
 * Module 1 — Student registration (flowchart 1.1 Student).
 *
 * Start → Display User Registration Form
 * → [loop] Enter Name, Email, Password and Account Details
 * → Decision: Registration Details Valid?  No → Display Validation Error → back to input
 * → Decision: Email Already Registered?    Yes → Display Existing Account Message → back to input
 * → No → Create User Account → Assign Student or Staff Role Permissions → Display Registration Confirmation → End
 */
import {
  attachPasswordStrengthChecklist, attachPasswordVisibilityToggle, createStudentUserAccount, isEmailAlreadyRegistered,
  isLibraryIdentifierAvailable, isStrongPassword, isValidEmail, isValidPhoneNumber, isValidStudentIdentifier,
} from '../../core/authentication-service.js';
import { createFormSubmissionWaiter, escapeHtml, getErrorMessage, refreshIcons, setButtonLoading, showToast } from '../../core/user-interface-helpers.js';

const registerForm = document.getElementById('register-form');
const passwordInput = document.getElementById('password-input');
const registerNotice = document.getElementById('register-notice');
const submitButton = document.getElementById('register-submit-button');

// Start → Display User Registration Form
attachPasswordVisibilityToggle(passwordInput, document.getElementById('password-toggle-button'));
attachPasswordStrengthChecklist(passwordInput, document.getElementById('password-rules-list'));
refreshIcons();

function setFieldError(fieldName, message) {
  const errorElement = registerForm.querySelector(`[data-error-for="${fieldName}"]`);
  const inputElement = registerForm.querySelector(`[name="${fieldName}"]`);
  if (errorElement) { errorElement.textContent = message; errorElement.hidden = !message; }
  inputElement?.setAttribute('aria-invalid', String(Boolean(message)));
}

function showRegisterNotice(messageHtml, variant) {
  registerNotice.className = `notice ${variant}`;
  registerNotice.innerHTML = messageHtml;
  registerNotice.hidden = false;
  registerNotice.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** Decision: Registration Details Valid? — returns an object of field → message (empty when valid) */
async function validateRegistrationDetails(formValues) {
  const fieldErrors = {
    full_name: formValues.full_name.length >= 3 ? '' : 'Please enter your full name.',
    library_identifier: isValidStudentIdentifier(formValues.library_identifier) ? '' : 'Use a letter followed by 6–10 digits, e.g. S2026001.',
    phone_number: isValidPhoneNumber(formValues.phone_number) ? '' : 'Enter a valid phone number, e.g. 012-345 6789.',
    email: isValidEmail(formValues.email) ? '' : 'Please enter a valid university email address.',
    faculty: formValues.faculty ? '' : 'Please select your faculty.',
    year_of_study: formValues.year_of_study ? '' : 'Please select your year of study.',
    programme: formValues.programme.length >= 3 ? '' : 'Please enter your programme.',
    password: isStrongPassword(formValues.password) ? '' : 'Your password does not meet all the requirements.',
    confirm_password: formValues.confirm_password && formValues.password === formValues.confirm_password ? '' : 'Passwords do not match.',
    accepted_library_policy: formValues.accepted_library_policy ? '' : 'You must agree to follow the library policy to register.',
  };
  // Student ID must be unique
  if (!fieldErrors.library_identifier && !(await isLibraryIdentifierAvailable(formValues.library_identifier))) {
    fieldErrors.library_identifier = `Student ID ${formValues.library_identifier.toUpperCase()} is already registered.`;
  }
  return Object.fromEntries(Object.entries(fieldErrors).filter(([, message]) => message));
}

async function studentRegistrationFlow() {
  const registrationFormWaiter = createFormSubmissionWaiter(registerForm);

  // Backward arrows to "Enter Name, Email, Password and Account Details" → this while loop
  while (true) {
    // Input: Enter Name, Email, Password and Account Details
    const registrationDetails = await registrationFormWaiter.nextSubmission();
    registerNotice.hidden = true;
    setButtonLoading(submitButton, true, 'Checking…');

    try {
      // Step: Decision - Registration Details Valid?
      const validationErrors = await validateRegistrationDetails(registrationDetails);
      ['full_name', 'library_identifier', 'phone_number', 'email', 'faculty', 'year_of_study', 'programme', 'password', 'confirm_password', 'accepted_library_policy']
        .forEach((fieldName) => setFieldError(fieldName, validationErrors[fieldName] || ''));
      if (Object.keys(validationErrors).length) {
        // No → Display Validation Error → back to input
        showToast('Please fix the highlighted fields.', 'error');
        registerForm.querySelector(`[name="${Object.keys(validationErrors)[0]}"]`)?.focus();
        continue;
      }

      // Step: Decision - Email Already Registered?
      if (await isEmailAlreadyRegistered(registrationDetails.email)) {
        // Yes → Display Existing Account Message → back to input
        showRegisterNotice(`<p><strong>An account with ${escapeHtml(registrationDetails.email)} already exists.</strong> <a href="login.html">Sign in</a> or use “Forgot password?”.</p>`, 'is-warning');
        continue;
      }

      // No → Create User Account → Assign Student or Staff Role Permissions (trigger assigns "student")
      setButtonLoading(submitButton, true, 'Creating account…');
      const creationResult = await createStudentUserAccount({
        fullName: registrationDetails.full_name,
        libraryIdentifier: registrationDetails.library_identifier,
        phoneNumber: registrationDetails.phone_number,
        email: registrationDetails.email,
        faculty: registrationDetails.faculty,
        yearOfStudy: registrationDetails.year_of_study,
        programme: registrationDetails.programme,
        password: registrationDetails.password,
      });
      if (creationResult.isEmailAlreadyRegistered) {
        showRegisterNotice(`<p><strong>An account with ${escapeHtml(registrationDetails.email)} already exists.</strong> <a href="login.html">Sign in</a> instead.</p>`, 'is-warning');
        continue; // back to input
      }

      // Output: Display Registration Confirmation → End
      registerForm.hidden = true;
      if (creationResult.needsEmailConfirmation) {
        showRegisterNotice(`<p><strong>Registration successful — please verify your email.</strong> We sent a link to <strong>${escapeHtml(registrationDetails.email)}</strong>. Click it, then sign in with your Student ID. (Check your spam folder too.)</p>`, 'is-success');
        showToast('Account saved. Check your email to verify it.');
      } else {
        showToast('Registration successful.');
        window.location.href = '../student/dashboard.html';
      }
      return;
    } catch (registrationError) {
      showRegisterNotice(`<p>${escapeHtml(getErrorMessage(registrationError))}</p>`, 'is-danger');
      showToast('Registration failed — see the message at the top.', 'error');
    } finally {
      setButtonLoading(submitButton, false);
    }
  }
}

studentRegistrationFlow();
```

## `js/pages/staff/user-management-page.js`

```javascript
/**
 * Module 1 (Staff) — User Management. Implements these flowcharts:
 *   1.1 Staff  Add New User
 *   1.2 Staff  View User Profile
 *   1.3 Staff  Edit User Profile
 *   1.4 Staff  Delete Account
 *   1.5 (Student chart, staff side)  Staff Scans QR Code? → Retrieve Linked User Account → Display Account Details for Checkout
 * Start of every chart: "Staff Opens User Management" = this page loading (staff only).
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { retrieveLinkedUserAccount, startQrScanner } from '../../core/qr-code-helpers.js';
import {
  createUserAccount, deleteUserAccount, checkUnreturnedBooksOrUnpaidFines, showFieldValidationErrors, validateProfileDetails,
} from '../../core/user-account-service.js';
import { cleanSearchText } from '../../core/catalog-helpers.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate,
  getBorrowingDisplayStatus, getErrorMessage, getInitials, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState,
  setButtonLoading, setupTabs, showToast, waitForAnswerButton,
} from '../../core/user-interface-helpers.js';

// Start → Staff Opens User Management
const staffProfile = await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'user-management', pageTitle: 'User Management' });
const libraryPolicies = await fetchLibraryPolicies();
const usersTableContainer = document.getElementById('users-table-container');
let loadedUsers = [];
let stopCameraScanner = null;

const { selectTab } = setupTabs(document.getElementById('user-management-tabs'), (tabKey) => { if (tabKey !== 'scan') stopCamera(); });
if (window.location.hash === '#scan') selectTab(document.getElementById('scan-tab'));

/* =====================================================================
   All users list (where staff "Select edit User Profile" / "Select delete account")
   ===================================================================== */
async function loadUsers() {
  usersTableContainer.innerHTML = renderLoadingState('Loading users…');
  let usersQuery = supabaseClient.from('profiles').select('*').order('created_at', { ascending: false }).limit(300);
  const roleFilter = document.getElementById('role-filter-select').value;
  const statusFilter = document.getElementById('status-filter-select').value;
  if (roleFilter) usersQuery = usersQuery.eq('user_role', roleFilter);
  if (statusFilter) usersQuery = usersQuery.eq('account_status', statusFilter);

  const { data, error } = await usersQuery;
  if (error) { usersTableContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load users', message: getErrorMessage(error) }); return refreshIcons(); }
  loadedUsers = data;

  usersTableContainer.innerHTML = loadedUsers.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Library users</caption>
      <thead><tr><th scope="col">Name</th><th scope="col">ID</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${loadedUsers.map((user) => `
        <tr>
          <td data-label="Name"><span class="table-primary-text">${escapeHtml(user.full_name)}</span><br><small>${escapeHtml(user.email)}</small></td>
          <td data-label="ID">${escapeHtml(user.library_identifier)}</td>
          <td data-label="Role">${user.user_role === 'staff' ? '<span class="chip">Staff</span>' : 'Student'}</td>
          <td data-label="Status">${createStatusBadge(user.account_status)}</td>
          <td data-label="Joined">${formatDate(user.created_at)}</td>
          <td class="table-actions">
            <button class="button button-ghost button-small" data-view-user="${user.id}">${icon('eye')} View</button>
            <button class="button button-secondary button-small" data-edit-user="${user.id}">${icon('pencil')} Edit</button>
            <button class="button button-ghost button-small" data-delete-user="${user.id}" aria-label="Delete account of ${escapeHtml(user.full_name)}">${icon('trash-2')} Delete</button>
          </td>
        </tr>`).join('')}
      </tbody>
    </table>` : renderEmptyState({ iconName: 'users-round', title: 'No users found' });
  refreshIcons();
}

usersTableContainer.addEventListener('click', (event) => {
  const viewButton = event.target.closest('[data-view-user]');
  const editButton = event.target.closest('[data-edit-user]');
  const deleteButton = event.target.closest('[data-delete-user]');
  if (viewButton) displayUserProfileDetailsModal(viewButton.dataset.viewUser);
  if (editButton) editUserProfileFlow(editButton.dataset.editUser);
  if (deleteButton) deleteAccountFlow(deleteButton.dataset.deleteUser);
});

/* =====================================================================
   Shared: Retrieve User Profile and Account Status → Display User Profile Details
   ===================================================================== */
async function retrieveUserProfileAndAccountStatus(userId) {
  const [profileResult, borrowingsResult, finesResult, readyReservationsResult] = await Promise.all([
    supabaseClient.from('profiles').select('*').eq('id', userId).single(),
    supabaseClient.from('borrowings').select('id, due_date, borrowing_status, book_items(item_barcode, books(title))')
      .eq('user_id', userId).eq('borrowing_status', 'borrowed').order('due_date'),
    supabaseClient.from('fines').select('fine_amount').eq('user_id', userId).eq('fine_status', 'unpaid'),
    supabaseClient.from('reservations').select('id, books(title)').eq('user_id', userId).eq('reservation_status', 'ready_for_pickup'),
  ]);
  if (profileResult.error) throw profileResult.error;
  return {
    profile: profileResult.data,
    activeBorrowings: borrowingsResult.data || [],
    unpaidFineTotal: (finesResult.data || []).reduce((total, fine) => total + Number(fine.fine_amount), 0),
    readyReservations: readyReservationsResult.data || [],
  };
}

function renderUserProfileDetailsHtml({ profile, activeBorrowings, unpaidFineTotal, readyReservations }, { showCheckoutActions = true } = {}) {
  return `
    <div class="cluster" style="gap:1rem;margin-bottom:1rem">
      <span class="user-avatar is-large" aria-hidden="true">${escapeHtml(getInitials(profile.full_name))}</span>
      <div>
        <h3 style="margin:0">${escapeHtml(profile.full_name)}</h3>
        <p class="text-muted" style="margin:0">${escapeHtml(profile.library_identifier)} · ${profile.user_role === 'staff' ? 'Staff' : 'Student'}</p>
        ${createStatusBadge(profile.account_status)}
      </div>
    </div>
    <dl class="detail-list">
      <dt>Email</dt><dd>${escapeHtml(profile.email)}</dd>
      <dt>Phone</dt><dd>${escapeHtml(profile.phone_number || '—')}</dd>
      ${profile.user_role === 'student' ? `
        <dt>Faculty</dt><dd>${escapeHtml(profile.faculty || '—')}</dd>
        <dt>Programme</dt><dd>${escapeHtml(profile.programme || '—')}</dd>
        <dt>Year</dt><dd>${escapeHtml(profile.year_of_study || '—')}</dd>` : ''}
      <dt>Account status</dt><dd>${escapeHtml(profile.account_status)}</dd>
      <dt>Unpaid fines</dt><dd>${unpaidFineTotal ? `<span class="status-badge is-danger">${formatCurrency(unpaidFineTotal, libraryPolicies.currency_code)}</span>` : 'None'}</dd>
      <dt>Borrowing</dt><dd>${activeBorrowings.length} of ${libraryPolicies.maximum_active_borrowings} books</dd>
    </dl>
    ${readyReservations.length ? `<div class="notice is-success" style="margin-top:1rem">${icon('bell-ring')}<p>Reservation ready for pickup: ${readyReservations.map((reservation) => escapeHtml(reservation.books.title)).join(', ')}</p></div>` : ''}
    <h4 style="margin-top:1.25rem">Books on loan</h4>
    ${activeBorrowings.length ? `<ul class="item-list">${activeBorrowings.map((borrowing) => `
      <li class="item-list-row">
        <div class="item-list-content"><p class="item-list-title">${escapeHtml(borrowing.book_items.books.title)}</p>
        <p class="item-list-meta">${escapeHtml(borrowing.book_items.item_barcode)} · due ${formatDate(borrowing.due_date)}</p></div>
        ${createStatusBadge(getBorrowingDisplayStatus(borrowing))}
      </li>`).join('')}</ul>` : '<p class="text-muted">No books on loan.</p>'}
    ${showCheckoutActions ? `<div class="cluster" style="margin-top:1rem">
      <a class="button button-primary button-small" href="circulation-desk.html?student=${encodeURIComponent(profile.library_identifier)}">${icon('arrow-left-right')} Check out / return</a>
      <a class="button button-secondary button-small" href="fines-management.html?student=${encodeURIComponent(profile.library_identifier)}">${icon('wallet')} Fines</a>
    </div>` : ''}`;
}

/** Output: Display User Profile Details (in a modal) */
async function displayUserProfileDetailsModal(userId) {
  const { modalElement } = openModal({ title: 'User Profile Details', bodyHtml: renderLoadingState(), isWide: true });
  try {
    modalElement.querySelector('.modal-body').innerHTML = renderUserProfileDetailsHtml(await retrieveUserProfileAndAccountStatus(userId));
  } catch (retrieveError) {
    modalElement.querySelector('.modal-body').innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(retrieveError) });
  }
  refreshIcons();
}

/* =====================================================================
   Flowchart 1.1 Staff — Add New User
   Start → Opens User Management → Select Add New User → [loop] Enter User Name, Email, Password and Role
   → All Details Valid? (No → Display Validation Error → back to input)
   → Email Already Registered? (Yes → Display Duplicate Account Message → back to input)
   → Confirm New Account? (No → End)
   → Create User Account → Assign Staff or Student Role Permissions → Display Account Creation Confirmation → End
   ===================================================================== */
function validateNewUserDetails(newUserDetails) {
  const validationErrors = validateProfileDetails(
    { full_name: newUserDetails.full_name, library_identifier: newUserDetails.library_identifier }, { isStudentProfile: false },
  );
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(newUserDetails.email)) validationErrors.email = 'Enter a valid email address.';
  const password = newUserDetails.password || '';
  if (!(password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password))) {
    validationErrors.password = 'Password needs 8+ characters with upper and lower case letters, a number and a symbol.';
  }
  if (!['student', 'staff'].includes(newUserDetails.user_role)) validationErrors.user_role = 'Choose Student or Staff.';
  return validationErrors;
}

async function addNewUserFlow() {
  // Step: Select Add New User → show the input form
  const { modalElement, closeModal } = openModal({
    title: 'Add New User',
    isWide: true,
    bodyHtml: `
      <div id="add-user-message" aria-live="assertive"></div>
      <form id="add-user-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field spans-full"><label class="form-label" for="new-user-name">User name (full name)</label>
          <input class="form-input" id="new-user-name" name="full_name" required autocomplete="off"><span class="form-error" data-error-for="full_name" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-email">Email</label>
          <input class="form-input" id="new-user-email" name="email" type="email" required autocomplete="off"><span class="form-error" data-error-for="email" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-password">Password</label>
          <input class="form-input" id="new-user-password" name="password" type="password" required autocomplete="new-password"><span class="form-error" data-error-for="password" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-role">Role</label>
          <select class="form-select" id="new-user-role" name="user_role" required>
            <option value="">Choose role</option><option value="student">Student</option><option value="staff">Staff</option>
          </select><span class="form-error" data-error-for="user_role" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-identifier">Student / Staff ID (used to sign in)</label>
          <input class="form-input" id="new-user-identifier" name="library_identifier" required autocapitalize="characters" placeholder="S2026002 or STF002">
          <span class="form-error" data-error-for="library_identifier" hidden></span></div>
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="add-user-form" id="add-user-submit-button">Continue</button>`,
    onClose: () => addUserFormWaiter.cancel(),
  });
  const addUserForm = modalElement.querySelector('#add-user-form');
  const messageElement = modalElement.querySelector('#add-user-message');
  const submitButton = modalElement.querySelector('#add-user-submit-button');
  const addUserFormWaiter = createFormSubmissionWaiter(addUserForm);
  const showMessage = (message, variant = 'is-danger') => {
    messageElement.innerHTML = message ? `<div class="notice ${variant}" style="margin-bottom:1rem">${icon('circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
    refreshIcons();
  };

  // Backward arrows to "Enter User Name, Email, Password and Role" → this while loop
  while (true) {
    // Input: Enter User Name, Email, Password and Role
    const newUserDetails = await addUserFormWaiter.nextSubmission();
    if (newUserDetails === null) return; // form closed → End
    newUserDetails.email = newUserDetails.email.toLowerCase();
    newUserDetails.library_identifier = newUserDetails.library_identifier.toUpperCase();
    showMessage('');

    // Step: Decision - All Details Valid?
    const validationErrors = validateNewUserDetails(newUserDetails);
    showFieldValidationErrors(addUserForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to input
      showMessage('Display Validation Error: please fix the highlighted fields.');
      continue;
    }

    // Step: Decision - Email Already Registered?
    const { count: existingEmailCount } = await supabaseClient.from('profiles').select('id', { count: 'exact', head: true }).eq('email', newUserDetails.email);
    if (existingEmailCount) {
      // Yes → Display Duplicate Account Message → back to input
      showMessage(`An account with ${newUserDetails.email} already exists.`);
      continue;
    }

    // Step: Decision - Confirm New Account?
    const isNewAccountConfirmed = await confirmAction({
      title: 'Confirm new account?',
      message: `Create a ${newUserDetails.user_role} account for ${newUserDetails.full_name} (${newUserDetails.library_identifier}, ${newUserDetails.email})?`,
      confirmLabel: 'Create account',
    });
    if (!isNewAccountConfirmed) {
      // No → End
      closeModal();
      showToast('No account was created.', 'information');
      return;
    }

    // Step: Create User Account → Assign Staff or Student Role Permissions (Edge Function, re-checks the decisions)
    setButtonLoading(submitButton, true, 'Creating…');
    const creationResult = await createUserAccount({
      fullName: newUserDetails.full_name, email: newUserDetails.email, password: newUserDetails.password,
      userRole: newUserDetails.user_role, libraryIdentifier: newUserDetails.library_identifier,
    });
    setButtonLoading(submitButton, false);

    if (creationResult.step === 'display_validation_error') {
      showFieldValidationErrors(addUserForm, creationResult.validation_errors || {});
      showMessage('Display Validation Error: please fix the highlighted fields.');
      continue; // back to input
    } else if (creationResult.step === 'display_duplicate_account_message') {
      showMessage(creationResult.message);
      continue; // back to input
    } else if (!creationResult.isSuccessful) {
      showMessage(creationResult.message);
      showToast(creationResult.message, 'error');
      continue;
    }

    // Output: Display Account Creation Confirmation → End
    const createdProfile = creationResult.profile;
    modalElement.querySelector('.modal-body').innerHTML = `
      <div class="notice is-success">${icon('circle-check')}<div>
        <p><strong>Account created.</strong></p>
        <p>${escapeHtml(createdProfile.full_name)} can now sign in with ID <strong>${escapeHtml(createdProfile.library_identifier)}</strong> as <strong>${escapeHtml(createdProfile.user_role)}</strong>.</p>
      </div></div>`;
    modalElement.querySelector('.modal-footer').innerHTML = '<button class="button button-primary" data-close-modal>Done</button>';
    refreshIcons();
    showToast('Account created.');
    loadUsers();
    return;
  }
}
document.getElementById('add-new-user-button').addEventListener('click', addNewUserFlow);

/* =====================================================================
   Flowchart 1.2 Staff — View User Profile
   Start → Staff Opens User Management → Select View User Profile → [loop] Enter User ID or Search Details
   → Search User Records → User Found?
       Yes → Retrieve User Profile and Account Status → Display User Profile Details → End
       No  → Display User Not Found → Search Again? (Yes → back to input | No → End)
   ===================================================================== */
const viewProfileSearchForm = document.getElementById('view-profile-search-form');
const viewProfileResultElement = document.getElementById('view-profile-result');
const viewProfileFormWaiter = createFormSubmissionWaiter(viewProfileSearchForm);

async function viewUserProfileFlow() {
  while (true) {
    // Input: Enter User ID or Search Details
    const { search_details: searchDetails } = await viewProfileFormWaiter.nextSubmission();
    const cleanedSearchDetails = cleanSearchText(searchDetails);
    viewProfileResultElement.innerHTML = renderLoadingState('Searching user records…');

    // Step: Search User Records (exact ID first, then name / email)
    let { data: matchingUsers } = await supabaseClient.from('profiles').select('id, full_name, library_identifier, user_role, account_status')
      .eq('library_identifier', cleanedSearchDetails.toUpperCase());
    if (!matchingUsers?.length && cleanedSearchDetails) {
      ({ data: matchingUsers } = await supabaseClient.from('profiles').select('id, full_name, library_identifier, user_role, account_status')
        .or(`full_name.ilike.%${cleanedSearchDetails}%,email.ilike.%${cleanedSearchDetails}%`).limit(20));
    }

    // Step: Decision - User Found?
    if (matchingUsers?.length) {
      // Yes → Retrieve User Profile and Account Status → Display User Profile Details → End
      const userProfileDetails = await retrieveUserProfileAndAccountStatus(matchingUsers[0].id);
      viewProfileResultElement.innerHTML = `
        ${matchingUsers.length > 1 ? `<div class="notice" style="margin-bottom:1rem">${icon('users-round')}<div><p>${matchingUsers.length} users match. Showing the first; choose another:</p>
          <div class="cluster" style="margin-top:0.4rem">${matchingUsers.slice(1).map((user) => `<button class="button button-ghost button-small" data-show-profile="${user.id}">${escapeHtml(user.full_name)} (${escapeHtml(user.library_identifier)})</button>`).join('')}</div></div></div>` : ''}
        <div id="view-profile-details">${renderUserProfileDetailsHtml(userProfileDetails)}</div>`;
      refreshIcons();
      return; // End
    }

    // No → Display User Not Found
    viewProfileResultElement.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${icon('user-x')}</div>
        <h3>User Not Found</h3>
        <p>No account matches “${escapeHtml(searchDetails)}”.</p>
        <p><strong>Search again?</strong></p>
        <div class="cluster" style="justify-content:center">
          <button class="button button-primary button-small" data-answer="yes">Yes</button>
          <button class="button button-secondary button-small" data-answer="no">No</button>
        </div>
      </div>`;
    refreshIcons();

    // Step: Decision - Search Again?
    const searchAgainAnswer = await waitForAnswerButton(viewProfileResultElement);
    if (searchAgainAnswer === 'yes') {
      // Yes → back to "Enter User ID or Search Details"
      viewProfileSearchForm.reset();
      document.getElementById('view-profile-search-input').focus();
      viewProfileResultElement.innerHTML = renderEmptyState({ iconName: 'user-search', title: 'Search for a user', message: 'Enter a User ID, name or email.' });
      refreshIcons();
      continue;
    }
    // No → End
    viewProfileResultElement.innerHTML = renderEmptyState({ iconName: 'user-search', title: 'Search ended', message: 'Enter new search details to start again.' });
    refreshIcons();
    return;
  }
}

viewProfileResultElement.addEventListener('click', async (event) => {
  const showProfileButton = event.target.closest('[data-show-profile]');
  if (!showProfileButton) return;
  document.getElementById('view-profile-details').innerHTML = renderUserProfileDetailsHtml(await retrieveUserProfileAndAccountStatus(showProfileButton.dataset.showProfile));
  refreshIcons();
});

/* =====================================================================
   Flowchart 1.3 Staff — Edit User Profile
   Start → Staff Opens User Management → Select edit User Profile → Display profile
   → [loop] Enter new user details → All details valid? (No → Display Validation Error → back to input)
   → Yes → Update User Profile and Account Status → Display User Profile Details → End
   ===================================================================== */
async function editUserProfileFlow(userId) {
  // Step: Display profile (fresh from the database)
  const { data: user, error } = await supabaseClient.from('profiles').select('*').eq('id', userId).single();
  if (error) return showToast(getErrorMessage(error), 'error');
  const isEditingSelf = user.id === staffProfile.id;
  const isStudentProfile = user.user_role === 'student';
  const fieldValue = (fieldName) => escapeHtml(user[fieldName] ?? '');

  const { modalElement, closeModal } = openModal({
    title: `Edit User Profile — ${user.full_name}`,
    isWide: true,
    bodyHtml: `
      <form id="edit-user-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field spans-full"><label class="form-label" for="edit-full-name">Full name</label>
          <input class="form-input" id="edit-full-name" name="full_name" value="${fieldValue('full_name')}" required><span class="form-error" data-error-for="full_name" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-identifier">Student / Staff ID</label>
          <input class="form-input" id="edit-identifier" name="library_identifier" value="${fieldValue('library_identifier')}" required><span class="form-error" data-error-for="library_identifier" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-phone">Phone</label>
          <input class="form-input" id="edit-phone" name="phone_number" value="${fieldValue('phone_number')}"><span class="form-error" data-error-for="phone_number" hidden></span></div>
        ${isStudentProfile ? `
        <div class="form-field"><label class="form-label" for="edit-faculty">Faculty</label>
          <input class="form-input" id="edit-faculty" name="faculty" value="${fieldValue('faculty')}"><span class="form-error" data-error-for="faculty" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-programme">Programme</label>
          <input class="form-input" id="edit-programme" name="programme" value="${fieldValue('programme')}"><span class="form-error" data-error-for="programme" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-year">Year of study</label>
          <input class="form-input" id="edit-year" name="year_of_study" type="number" min="1" max="7" value="${fieldValue('year_of_study')}"><span class="form-error" data-error-for="year_of_study" hidden></span></div>` : ''}
        <div class="form-field"><label class="form-label" for="edit-role">Role</label>
          <select class="form-select" id="edit-role" name="user_role" ${isEditingSelf ? 'disabled' : ''}>
            <option value="student" ${user.user_role === 'student' ? 'selected' : ''}>Student</option>
            <option value="staff" ${user.user_role === 'staff' ? 'selected' : ''}>Staff</option>
          </select></div>
        <div class="form-field"><label class="form-label" for="edit-status">Account status</label>
          <select class="form-select" id="edit-status" name="account_status" ${isEditingSelf ? 'disabled' : ''}>
            ${['active', 'suspended', 'archived'].map((status) => `<option value="${status}" ${user.account_status === status ? 'selected' : ''}>${status[0].toUpperCase() + status.slice(1)}</option>`).join('')}
          </select></div>
        ${isEditingSelf ? '<p class="form-help spans-full form-field">You cannot change your own role or status.</p>' : ''}
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="edit-user-form" id="save-user-button">Update</button>`,
    onClose: () => editFormWaiter.cancel(),
  });
  const editUserForm = modalElement.querySelector('#edit-user-form');
  const saveButton = modalElement.querySelector('#save-user-button');
  const editFormWaiter = createFormSubmissionWaiter(editUserForm);

  while (true) {
    // Input: Enter new user details
    const newUserDetails = await editFormWaiter.nextSubmission();
    if (newUserDetails === null) return; // closed → End
    newUserDetails.library_identifier = newUserDetails.library_identifier.toUpperCase();

    // Step: Decision - All details valid?
    const validationErrors = validateProfileDetails(newUserDetails, { isStudentProfile });
    if (!validationErrors.library_identifier && newUserDetails.library_identifier !== user.library_identifier) {
      const { count: identifierCount } = await supabaseClient.from('profiles').select('id', { count: 'exact', head: true }).eq('library_identifier', newUserDetails.library_identifier);
      if (identifierCount) validationErrors.library_identifier = `ID ${newUserDetails.library_identifier} is already used.`;
    }
    showFieldValidationErrors(editUserForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to "Enter new user details"
      showToast('Display Validation Error: please fix the highlighted fields.', 'error');
      continue;
    }

    // Yes → Update User Profile and Account Status
    const profileUpdates = {
      full_name: newUserDetails.full_name, library_identifier: newUserDetails.library_identifier, phone_number: newUserDetails.phone_number || null,
    };
    if (isStudentProfile) Object.assign(profileUpdates, { faculty: newUserDetails.faculty, programme: newUserDetails.programme, year_of_study: Number(newUserDetails.year_of_study) });
    if (!isEditingSelf) Object.assign(profileUpdates, { user_role: newUserDetails.user_role, account_status: newUserDetails.account_status });

    setButtonLoading(saveButton, true, 'Updating…');
    const { error: updateError } = await supabaseClient.from('profiles').update(profileUpdates).eq('id', user.id);
    setButtonLoading(saveButton, false);
    if (updateError) { showToast(getErrorMessage(updateError), 'error'); continue; }

    // Output: Display User Profile Details → End
    closeModal();
    showToast('User profile updated.');
    loadUsers();
    displayUserProfileDetailsModal(user.id);
    return;
  }
}

/* =====================================================================
   Flowchart 1.4 Staff — Delete Account
   Start → Staff Opens User Management → Select delete account → Retrieve prefer delete User Profile
   → Confirm deletion?  No → Display Account Deletion Error → back to "Select delete account"
   → Yes → Is the staff authorized to delete this specific role?  No → Display "Permission Denied" → back to "Select delete account"
   → Yes → [added on request] unreturned books / unpaid fines? → "Cannot delete"
   → Account deleted → Display "Account Deleted" → End
   "Back to Select delete account" = the user list stays open so staff can choose again.
   ===================================================================== */
const ROLES_STAFF_MAY_DELETE = ['student']; // decision rule agreed for the diamond "authorized to delete this specific role?"

async function deleteAccountFlow(userId) {
  // Step: Retrieve prefer delete User Profile
  const { data: userToDelete, error } = await supabaseClient.from('profiles').select('id, full_name, library_identifier, user_role').eq('id', userId).single();
  if (error) return showToast(getErrorMessage(error), 'error');

  // Step: Decision - Confirm deletion?
  const isDeletionConfirmed = await confirmAction({
    title: 'Confirm deletion?',
    message: `Permanently delete the account of ${userToDelete.full_name} (${userToDelete.library_identifier})? Their history will be removed too.`,
    confirmLabel: 'Delete account', isDanger: true,
  });
  if (!isDeletionConfirmed) {
    // No → Display Account Deletion Error → back to Select delete account
    return showToast('Account deletion cancelled — the account was not deleted.', 'warning');
  }

  // Step: Decision - Is the staff authorized to delete this specific role?
  const isStaffAuthorized = userToDelete.id !== staffProfile.id && ROLES_STAFF_MAY_DELETE.includes(userToDelete.user_role);
  if (!isStaffAuthorized) {
    // No → Display "Permission Denied" → back to Select delete account
    return showToast('Permission Denied: staff can only delete student accounts (not staff accounts or their own).', 'error');
  }

  // Added check (agreed): unreturned books or unpaid fines → "Cannot delete"
  const blockingItems = await checkUnreturnedBooksOrUnpaidFines(userToDelete.id).catch((checkError) => { showToast(getErrorMessage(checkError), 'error'); return null; });
  if (!blockingItems) return;
  if (blockingItems.has_unreturned_books_or_unpaid_fines) {
    return showToast(`Cannot delete: ${blockingItems.unreturned_book_count} unreturned book(s) and ${blockingItems.unpaid_fine_count} unpaid fine(s).`, 'error');
  }

  // Yes → Account deleted (Edge Function re-checks permission and the books/fines rule)
  const deletionResult = await deleteUserAccount(userToDelete.id);
  if (deletionResult.step === 'display_permission_denied') return showToast('Permission Denied', 'error');
  if (deletionResult.step === 'display_cannot_delete') return showToast('Cannot delete: the student still has books or unpaid fines.', 'error');
  if (!deletionResult.isSuccessful) return showToast(deletionResult.message, 'error');

  // Output: Display "Account Deleted" → End
  showToast(`Account Deleted: ${userToDelete.full_name} (${userToDelete.library_identifier}).`);
  loadUsers();
}

/* =====================================================================
   Flowchart 1.5 (Student chart) — staff side of "Staff Scans QR Code?"
   Yes → Retrieve Linked User Account → Display Account Details for Checkout → End
   ===================================================================== */
const scannedUserPanel = document.getElementById('scanned-user-panel');

async function handleStaffScansQrCode(scannedText) {
  scannedUserPanel.innerHTML = renderLoadingState('Retrieving linked user account…');
  // Step: Retrieve Linked User Account
  const linkedProfile = await retrieveLinkedUserAccount(scannedText).catch(() => null);
  if (!linkedProfile) {
    scannedUserPanel.innerHTML = renderEmptyState({ iconName: 'user-x', title: 'No account linked to this card', message: 'Ask the student to open their Digital Library Card again, or type their ID.' });
    return refreshIcons();
  }
  // Output: Display Account Details for Checkout
  scannedUserPanel.innerHTML = renderUserProfileDetailsHtml(await retrieveUserProfileAndAccountStatus(linkedProfile.id));
  refreshIcons();
  if (navigator.vibrate) navigator.vibrate(80);
}

async function stopCamera() {
  if (stopCameraScanner) await stopCameraScanner();
  stopCameraScanner = null;
  document.getElementById('start-camera-button').hidden = false;
  document.getElementById('stop-camera-button').hidden = true;
}

document.getElementById('start-camera-button').addEventListener('click', async (event) => {
  const startButton = event.currentTarget;
  setButtonLoading(startButton, true, 'Starting…');
  try {
    stopCameraScanner = await startQrScanner('qr-scanner-area', handleStaffScansQrCode);
    startButton.hidden = true;
    document.getElementById('stop-camera-button').hidden = false;
  } catch (cameraError) {
    showToast(cameraError?.message || 'Could not start the camera. Allow camera access or type the ID instead.', 'error');
  } finally {
    setButtonLoading(startButton, false);
  }
});
document.getElementById('stop-camera-button').addEventListener('click', stopCamera);
document.getElementById('manual-lookup-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const typedIdentifier = document.getElementById('manual-identifier-input').value.trim();
  if (typedIdentifier) handleStaffScansQrCode(typedIdentifier);
});

/* ================= Start ================= */
document.getElementById('role-filter-select').addEventListener('change', loadUsers);
document.getElementById('status-filter-select').addEventListener('change', loadUsers);
loadUsers();

// Flowchart 1.2 can run any number of times: each run ends, then waits for the next search
(async function keepViewUserProfileAvailable() {
  while (true) await viewUserProfileFlow();
})();

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'users', tableNames: ['profiles'], onChange: loadUsers });
```

## `js/pages/shared/profile-page.js`

```javascript
/**
 * Module 1 — My Profile. Implements these flowcharts:
 *   1.2 Student  View User Profile   (Account active? → details, or warning banner)
 *   1.3 Student  Edit User Profile   (also used by staff for their own profile)
 *   1.4 Student  Delete account      (unreturned books / unpaid fines check → confirm → delete → log out)
 * Start: "Student Opens User Management" = opening this page.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  attachPasswordStrengthChecklist, isStaffProfile, isStrongPassword, signOutCurrentUser, updateCurrentUserPassword,
} from '../../core/authentication-service.js';
import {
  checkUnreturnedBooksOrUnpaidFines, deleteUserAccount, showFieldValidationErrors, validateProfileDetails,
} from '../../core/user-account-service.js';
import {
  confirmAction, createFormSubmissionWaiter, escapeHtml, formatCurrency, formatDate, getErrorMessage, getInitials, icon,
  refreshIcons, setButtonLoading, showToast,
} from '../../core/user-interface-helpers.js';

// Start → Student Opens User Management → Select View User Profile
// allowInactiveAccount: this page itself shows the warning banner for inactive accounts (flowchart 1.2)
let userProfile = await startProtectedPage({ activePageKey: 'profile', pageTitle: 'My Profile', allowInactiveAccount: true });
const isStaffUser = isStaffProfile(userProfile);
document.querySelectorAll('[data-student-only]').forEach((studentOnlyElement) => { studentOnlyElement.hidden = isStaffUser; });

/* =====================================================================
   Flowchart 1.2 Student — View User Profile
   Account active?  Yes → Retrieve User Profile and Account Status → Display User Profile Details → End
                    No  → Display Warning banner → End
   ===================================================================== */
async function viewUserProfileFlow() {
  // Step: Retrieve User Profile and Account Status (fresh copy)
  const { data: latestProfile, error } = await supabaseClient.from('profiles').select('*').eq('id', userProfile.id).single();
  if (error) return showToast(getErrorMessage(error), 'error');
  userProfile = latestProfile;

  // Step: Decision - Account active?
  if (userProfile.account_status !== 'active') {
    // No → Display Warning banner → End
    const warningBanner = document.getElementById('account-warning-banner');
    warningBanner.innerHTML = `${icon('shield-alert')}<div><p><strong>Your account is ${escapeHtml(userProfile.account_status)}.</strong></p>
      <p>Your profile can't be shown or changed. Please contact the library counter.</p></div>`;
    warningBanner.hidden = false;
    document.getElementById('profile-content').hidden = true;
    refreshIcons();
    return;
  }

  // Yes → Display User Profile Details → End
  document.getElementById('account-warning-banner').hidden = true;
  document.getElementById('profile-content').hidden = false;
  displayUserProfileDetails();
}

/** Output: Display User Profile Details */
function displayUserProfileDetails() {
  document.getElementById('profile-details-list').innerHTML = `
    <dt>Full name</dt><dd>${escapeHtml(userProfile.full_name)}</dd>
    <dt>ID</dt><dd>${escapeHtml(userProfile.library_identifier)}</dd>
    <dt>Email</dt><dd>${escapeHtml(userProfile.email)}</dd>
    <dt>Phone</dt><dd>${escapeHtml(userProfile.phone_number || '—')}</dd>
    ${isStaffUser ? '' : `
      <dt>Faculty</dt><dd>${escapeHtml(userProfile.faculty || '—')}</dd>
      <dt>Programme</dt><dd>${escapeHtml(userProfile.programme || '—')}</dd>
      <dt>Year of study</dt><dd>${escapeHtml(userProfile.year_of_study || '—')}</dd>`}
    <dt>Account status</dt><dd>${escapeHtml(userProfile.account_status)}</dd>
    <dt>Member since</dt><dd>${formatDate(userProfile.created_at)}</dd>`;
  document.getElementById('profile-avatar').textContent = getInitials(userProfile.full_name);
  document.getElementById('profile-name-heading').textContent = userProfile.full_name;
  document.getElementById('profile-role-text').textContent = `${isStaffUser ? 'Library Staff' : 'Student'} · ${userProfile.library_identifier}`;
  refreshIcons();
}

/* =====================================================================
   Flowchart 1.3 Student — Edit User Profile
   Select edit User Profile → Display profile → [loop] Enter new user details → All details valid?
     No  → Display Validation Error → back to "Enter new user details"
     Yes → Update User Profile and Account Status → Display User Profile Details → End
   ===================================================================== */
const profileForm = document.getElementById('profile-form');
const profileFormWaiter = createFormSubmissionWaiter(profileForm);
let isEditFlowRunning = false;

function fillEditForm() {
  document.getElementById('full-name-input').value = userProfile.full_name;
  document.getElementById('library-identifier-input').value = userProfile.library_identifier;
  document.getElementById('phone-number-input').value = userProfile.phone_number || '';
  document.getElementById('faculty-input').value = userProfile.faculty || '';
  document.getElementById('programme-input').value = userProfile.programme || '';
  document.getElementById('year-of-study-select').value = userProfile.year_of_study || '';
}

async function editUserProfileFlow() {
  if (isEditFlowRunning) return;
  isEditFlowRunning = true;
  // Step: Display profile (pre-filled form)
  fillEditForm();
  showFieldValidationErrors(profileForm, {});
  document.getElementById('edit-profile-card').hidden = false;
  document.getElementById('profile-details-card').hidden = true;
  document.getElementById('full-name-input').focus();

  while (true) {
    // Input: Enter new user details
    const newUserDetails = await profileFormWaiter.nextSubmission();
    if (newUserDetails === null) break; // Cancel → End

    // Step: Decision - All details valid?
    const validationErrors = validateProfileDetails(newUserDetails, { isStudentProfile: !isStaffUser });
    showFieldValidationErrors(profileForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to input
      document.getElementById('edit-profile-message').innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Please fix the highlighted fields.</p></div>`;
      refreshIcons();
      continue;
    }
    document.getElementById('edit-profile-message').innerHTML = '';

    // Yes → Update User Profile and Account Status (students can't change their status; a trigger keeps it)
    const profileUpdates = { full_name: newUserDetails.full_name, phone_number: newUserDetails.phone_number || null };
    if (!isStaffUser) Object.assign(profileUpdates, { faculty: newUserDetails.faculty, programme: newUserDetails.programme, year_of_study: Number(newUserDetails.year_of_study) });
    const saveButton = document.getElementById('save-profile-button');
    setButtonLoading(saveButton, true, 'Updating…');
    const { data: savedProfile, error } = await supabaseClient.from('profiles').update(profileUpdates).eq('id', userProfile.id).select('*').single();
    setButtonLoading(saveButton, false);
    if (error) { showToast(getErrorMessage(error), 'error'); continue; }

    // Output: Display User Profile Details → End
    userProfile = savedProfile;
    showToast('Profile updated.');
    break;
  }
  document.getElementById('edit-profile-card').hidden = true;
  document.getElementById('profile-details-card').hidden = false;
  displayUserProfileDetails();
  isEditFlowRunning = false;
}

document.getElementById('edit-profile-button').addEventListener('click', editUserProfileFlow);
// Cancel ends this edit (the flow ends without saving); Edit can start it again
document.getElementById('cancel-edit-button').addEventListener('click', () => profileFormWaiter.cancelPendingSubmission());

/* =====================================================================
   Flowchart 1.4 Student — Delete account
   Select delete account → Retrieve prefer delete User Profile → Check unreturned books or unpaid fines?
     Yes → Display "Cannot delete" → back to "Select delete account"
     No  → Confirm delete account?  No → Display Account Deletion Error → back to "Select delete account"
                                    Yes → Account deleted → Display "Account Deleted" and Logs out → End
   "Back to Select delete account" = the Delete button stays available.
   ===================================================================== */
async function deleteAccountFlow(event) {
  const deleteButton = event.currentTarget;
  const messageElement = document.getElementById('delete-account-message');
  const showDeleteMessage = (message, variant) => {
    messageElement.innerHTML = `<div class="notice ${variant}" style="margin-bottom:0.75rem">${icon(variant === 'is-danger' ? 'circle-alert' : 'info')}<p>${message}</p></div>`;
    refreshIcons();
  };

  // Step: Retrieve prefer delete User Profile + Decision: Check unreturned books or unpaid fines?
  setButtonLoading(deleteButton, true, 'Checking…');
  let blockingItems;
  try {
    blockingItems = await checkUnreturnedBooksOrUnpaidFines(userProfile.id);
  } catch (checkError) {
    setButtonLoading(deleteButton, false);
    return showToast(getErrorMessage(checkError), 'error');
  }
  setButtonLoading(deleteButton, false);

  if (blockingItems.has_unreturned_books_or_unpaid_fines) {
    // Yes → Display "Cannot delete" → back to Select delete account
    return showDeleteMessage(`<strong>Cannot delete.</strong> You have ${blockingItems.unreturned_book_count} unreturned book(s) and
      ${blockingItems.unpaid_fine_count} unpaid fine(s) (${formatCurrency(blockingItems.unpaid_fine_total)}). Return the books and pay the fines first.`, 'is-danger');
  }

  // No → Decision: Confirm delete account?
  const isDeleteConfirmed = await confirmAction({
    title: 'Confirm delete account?',
    message: 'Your account, borrowing history, bookings and registrations will be permanently deleted. This cannot be undone.',
    confirmLabel: 'Delete my account', isDanger: true,
  });
  if (!isDeleteConfirmed) {
    // No → Display Account Deletion Error → back to Select delete account
    return showDeleteMessage('Account deletion cancelled — your account was not deleted.', 'is-warning');
  }

  // Yes → Account deleted (Edge Function re-checks the books/fines rule on the server)
  setButtonLoading(deleteButton, true, 'Deleting…');
  const deletionResult = await deleteUserAccount(userProfile.id);
  setButtonLoading(deleteButton, false);
  if (deletionResult.step === 'display_cannot_delete') return showDeleteMessage('<strong>Cannot delete.</strong> You still have books or unpaid fines.', 'is-danger');
  if (!deletionResult.isSuccessful) return showToast(deletionResult.message, 'error');

  // Output: Display "Account Deleted" and Logs out → End
  showToast('Account Deleted. Signing you out…');
  setTimeout(signOutCurrentUser, 1500);
}
document.getElementById('delete-account-button').addEventListener('click', deleteAccountFlow);

/* ---------------- Change password (re-check the current password first) ---------------- */
attachPasswordStrengthChecklist(document.getElementById('new-password-input'), document.getElementById('new-password-rules'));
document.getElementById('change-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const currentPassword = document.getElementById('current-password-input').value;
  const newPassword = document.getElementById('new-password-input').value;
  if (!isStrongPassword(newPassword)) return showToast('The new password does not meet all requirements.', 'error');
  if (newPassword !== document.getElementById('confirm-new-password-input').value) return showToast('New passwords do not match.', 'error');

  const changePasswordButton = document.getElementById('change-password-button');
  setButtonLoading(changePasswordButton, true, 'Updating…');
  try {
    const { error: verifyError } = await supabaseClient.auth.signInWithPassword({ email: userProfile.email, password: currentPassword });
    if (verifyError) throw new Error('Your current password is incorrect.');
    await updateCurrentUserPassword(newPassword);
    event.target.reset();
    showToast('Password updated.');
  } catch (passwordError) {
    showToast(getErrorMessage(passwordError), 'error');
  } finally {
    setButtonLoading(changePasswordButton, false);
  }
});

/* ---------------- Start ---------------- */
await viewUserProfileFlow();

// Real-time: if staff change this account (e.g. suspend it), run flowchart 1.2 again — unless the user is editing
subscribeToTableChanges({
  channelName: 'my-profile',
  tableNames: ['profiles'],
  onChange: async () => { if (!isEditFlowRunning) await viewUserProfileFlow(); },
});
```

## `js/pages/shared/library-card-page.js`

```javascript
/**
 * Module 1 — Digital Library Card (flowchart 1.5 Student and 1.5 Staff).
 *
 * Start → Open Digital Library Card
 *   → Retrieve User Profile and Unique User Identifier
 *   → Decision: Existing QR Card Available?
 *        Yes → Retrieve Existing QR Card
 *        No  → Generate Unique Scannable QR Code → Associate QR Code with User Profile
 *   → Display Digital Library Card
 * Student chart: → Decision: Staff Scans QR Code?  (the scan happens on the staff device:
 *                  see "Desk scan" in staff/user-management-page.js) → End
 * Staff chart:   → Decision: Clock-in?  Yes → Update start time → Display clock-in time
 *                                       No  → Update end time   → Display clock-out time → End
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { buildLibraryCardQrText } from '../../core/qr-code-helpers.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  formatDate, formatTime, getErrorMessage, icon, refreshIcons, renderEmptyState, setButtonLoading, showToast,
} from '../../core/user-interface-helpers.js';

// Start → Open Digital Library Card
const userProfile = await startProtectedPage({ activePageKey: 'library-card', pageTitle: 'Digital Library Card' });
const isStaffUser = isStaffProfile(userProfile);

/* ================= Library card (both charts) ================= */

async function openDigitalLibraryCard() {
  const statusElement = document.getElementById('library-card-status');

  // Step: Retrieve User Profile and Unique User Identifier
  //  + Decision: Existing QR Card Available?  (the database function runs both branches; see 04-library-business-functions.sql)
  const { data: libraryCardResult, error } = await supabaseClient.rpc('get_or_create_library_card_code');
  if (error) {
    statusElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load your library card', message: getErrorMessage(error) });
    refreshIcons();
    return;
  }

  if (libraryCardResult.was_generated) {
    // No → Generate Unique Scannable QR Code → Associate QR Code with User Profile (done on the server)
    showToast('Your new library card has been created.');
  }
  // Yes → Retrieve Existing QR Card (nothing more to do: the stored code was returned)

  // Output: Display Digital Library Card
  displayDigitalLibraryCard(libraryCardResult.library_card_code);
}

function displayDigitalLibraryCard(libraryCardCode) {
  document.getElementById('library-card').hidden = false;
  document.getElementById('library-card-name').textContent = userProfile.full_name;
  document.getElementById('library-card-identifier').textContent = userProfile.library_identifier;
  document.getElementById('library-card-programme').textContent = isStaffUser ? 'Library Staff' : (userProfile.programme || '');
  document.getElementById('card-role-badge').textContent = isStaffUser ? 'Staff' : 'Student';
  document.getElementById('library-card-code-text').textContent = `Card number ${libraryCardCode}`;

  const qrContainerElement = document.getElementById('library-card-qr');
  const drawQrCode = () => {
    qrContainerElement.innerHTML = '';
    // QRCode comes from qrcodejs (loaded in the page <head>)
    new window.QRCode(qrContainerElement, {
      text: buildLibraryCardQrText(libraryCardCode), width: 220, height: 220,
      colorDark: '#27363a', colorLight: '#ffffff', correctLevel: window.QRCode.CorrectLevel.M,
    });
  };
  if (window.QRCode) drawQrCode(); else window.addEventListener('load', drawQrCode, { once: true });
}

document.getElementById('print-card-button').addEventListener('click', () => window.print());

/* ================= Flowchart 1.5 Staff: Clock-in? ================= */

let isCurrentlyClockedIn = false;

async function loadClockStatus() {
  const { data: recentShifts, error } = await supabaseClient.from('staff_attendance')
    .select('id, start_time, end_time').eq('staff_id', userProfile.id).order('start_time', { ascending: false }).limit(5);
  if (error) return showToast(getErrorMessage(error), 'error');

  isCurrentlyClockedIn = Boolean(recentShifts[0] && !recentShifts[0].end_time);
  const clockButton = document.getElementById('clock-button');
  clockButton.querySelector('span').textContent = isCurrentlyClockedIn ? 'Clock out' : 'Clock in';
  const statusBadge = document.getElementById('clock-status-badge');
  statusBadge.className = `status-badge ${isCurrentlyClockedIn ? 'is-success' : 'is-neutral'}`;
  statusBadge.textContent = isCurrentlyClockedIn ? `On shift since ${formatTime(recentShifts[0].start_time)}` : 'Not clocked in';

  document.getElementById('recent-shifts-list').innerHTML = recentShifts.length
    ? recentShifts.map((shift) => `
        <li class="item-list-row">
          <span class="item-list-icon">${icon('clock')}</span>
          <div class="item-list-content">
            <p class="item-list-title">${formatDate(shift.start_time)}</p>
            <p class="item-list-meta">${formatTime(shift.start_time)} – ${shift.end_time ? formatTime(shift.end_time) : 'now'}</p>
          </div>
        </li>`).join('')
    : `<li class="text-muted">No shifts recorded yet.</li>`;
  refreshIcons();
}

async function handleClockButton(event) {
  const clockButton = event.currentTarget;
  setButtonLoading(clockButton, true, 'Saving…');
  // Decision: Clock-in?  (the server decides from the open shift, so two tabs can't clock in twice)
  const { data: clockResult, error } = await supabaseClient.rpc('record_staff_clock_event');
  setButtonLoading(clockButton, false);
  if (error) return showToast(getErrorMessage(error), 'error');

  const resultTextElement = document.getElementById('clock-result-text');
  if (clockResult.clock_action === 'clock_in') {
    // Yes → Update start time → Display clock-in time
    resultTextElement.textContent = `Clocked in at ${formatTime(clockResult.start_time)}.`;
    showToast(`Clock-in time: ${formatTime(clockResult.start_time)}`);
  } else {
    // No → Update end time → Display clock-out time
    resultTextElement.textContent = `Clocked out at ${formatTime(clockResult.end_time)} (shift started ${formatTime(clockResult.start_time)}).`;
    showToast(`Clock-out time: ${formatTime(clockResult.end_time)}`);
  }
  await loadClockStatus();
}

/* ================= Start ================= */
await openDigitalLibraryCard();

if (isStaffUser) {
  document.getElementById('library-card-intro').textContent = 'Your staff card. Use the button below to clock in when your shift starts and clock out when it ends.';
  document.getElementById('staff-clock-panel').hidden = false;
  document.getElementById('clock-button').addEventListener('click', handleClockButton);
  await loadClockStatus();
  subscribeToTableChanges({ channelName: 'staff-clock', tableNames: ['staff_attendance'], onChange: loadClockStatus });
}
refreshIcons();
```

## `js/pages/staff/inventory-page.js`

```javascript
/**
 * Module 2 (Staff) — Catalogue Dashboard. Implements these flowcharts:
 *   2.1 Staff  Add New Item              (Validate and check → Input valid? → Update new item and status → "item added")
 *   2.2 Staff  Search inventory          (Any matching inventory records found? → Global Inventory Report / "No inventory records match")
 *   2.3 Staff  Edit item metadata        (Retrieve item details → pre-filled form → [loop] All details valid? → Update Metadata)
 *   2.4 Staff  Archive / Delete Record   (active borrowings or reservations? → unable / confirm → Update item status)
 * Start of every chart: "Staff Select Catalogue Dashboard" = opening this page.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { BOOK_FIELDS_WITH_COPIES, cleanSearchText, getAvailabilitySummary, renderBookCover } from '../../core/catalog-helpers.js';
import { fetchBookMetadataByIsbn, isValidIsbn, normaliseIsbn } from '../../core/google-books-service.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, getErrorMessage, getFormValues, icon, openModal,
  refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, showToast,
} from '../../core/user-interface-helpers.js';
import { showFieldValidationErrors } from '../../core/user-account-service.js';

// Start → Staff Select Catalogue Dashboard
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'inventory', pageTitle: 'Catalogue Dashboard' });

const inventoryTableContainer = document.getElementById('inventory-table-container');
const inventorySearchForm = document.getElementById('inventory-search-form');
const searchInput = document.getElementById('inventory-search-input');
const categorySelect = document.getElementById('inventory-category-select');
const statusSelect = document.getElementById('inventory-status-select');
const STAFF_EDITABLE_ITEM_STATUSES = ['available', 'damaged', 'lost', 'archived']; // borrowed / on_hold are set by the circulation functions
let loadedBooks = [];

async function loadCategoryOptions() {
  const { data } = await supabaseClient.from('books').select('category');
  const categories = [...new Set((data || []).map((book) => book.category).filter(Boolean))].sort();
  const selectedCategory = categorySelect.value;
  categorySelect.innerHTML = '<option value="">All categories</option>' + categories.map((category) => `<option>${escapeHtml(category)}</option>`).join('');
  categorySelect.value = selectedCategory;
  document.getElementById('category-suggestions')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<datalist id="category-suggestions">${categories.map((category) => `<option value="${escapeHtml(category)}">`).join('')}</datalist>`);
}

/* =====================================================================
   Flowchart 2.2 Staff — Search
   Staff Select search bar → [loop] Select filter and enter keywords → Retrieve item details
   → Decision: Any matching inventory records found?
       Yes → Display Global Inventory Report → End
       No  → Display "No inventory records match" → back to "Select filter and enter keywords"
   ===================================================================== */
async function searchInventoryFlow() {
  inventoryTableContainer.innerHTML = renderLoadingState('Retrieving item details…');

  // Input: Select filter and enter keywords
  const keywords = cleanSearchText(searchInput.value);

  // Step: Retrieve item details
  let booksQuery = supabaseClient.from('books').select(BOOK_FIELDS_WITH_COPIES).order('title').limit(500);
  if (keywords) booksQuery = booksQuery.or(`title.ilike.%${keywords}%,authors.ilike.%${keywords}%,isbn.ilike.%${keywords.replace(/-/g, '')}%`);
  if (categorySelect.value) booksQuery = booksQuery.eq('category', categorySelect.value);
  if (statusSelect.value) booksQuery = booksQuery.eq('book_status', statusSelect.value);
  const { data, error } = await booksQuery;
  if (error) {
    inventoryTableContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) });
    return refreshIcons();
  }
  loadedBooks = data;

  // Step: Decision - Any matching inventory records found?
  if (!loadedBooks.length) {
    // No → Display "No inventory records match" → back to "Select filter and enter keywords"
    document.getElementById('inventory-report-summary').innerHTML = '';
    inventoryTableContainer.innerHTML = renderEmptyState({
      iconName: 'search-x', title: 'No inventory records match', message: 'Change the filter or keywords and search again.',
    });
    refreshIcons();
    searchInput.focus();
    return;
  }

  // Yes → Display Global Inventory Report → End
  displayGlobalInventoryReport(loadedBooks);
}

function displayGlobalInventoryReport(books) {
  const allCopies = books.flatMap((book) => book.book_items);
  const countCopies = (itemStatus) => allCopies.filter((bookItem) => bookItem.item_status === itemStatus).length;
  const reportFigures = [
    { iconName: 'library-big', value: books.length, label: 'Titles in this report' },
    { iconName: 'layers', value: allCopies.length, label: 'Physical copies' },
    { iconName: 'book-check', value: countCopies('available'), label: 'Available on shelf', iconVariant: 'is-success' },
    { iconName: 'book-open', value: `${countCopies('borrowed')} / ${countCopies('on_hold')}`, label: 'Borrowed / on hold', iconVariant: 'is-accent' },
    { iconName: 'book-x', value: `${countCopies('damaged')} / ${countCopies('lost')}`, label: 'Damaged / lost', iconVariant: 'is-danger' },
    { iconName: 'archive', value: books.filter((book) => book.book_status === 'archived').length, label: 'Archived titles' },
  ];
  document.getElementById('inventory-report-summary').innerHTML = `
    <div class="card" style="grid-column:1/-1;padding:0.85rem 1.25rem"><h3 style="margin:0">${icon('file-bar-chart')} Global Inventory Report</h3></div>
    ${reportFigures.map((reportFigure) => `
      <div class="card statistic-card"><span class="statistic-icon ${reportFigure.iconVariant || ''}">${icon(reportFigure.iconName)}</span>
        <span><span class="statistic-value">${escapeHtml(reportFigure.value)}</span><br><span class="statistic-label">${escapeHtml(reportFigure.label)}</span></span></div>`).join('')}`;

  inventoryTableContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Global Inventory Report</caption>
      <thead><tr><th scope="col">Title</th><th scope="col">ISBN</th><th scope="col">Category</th><th scope="col">Shelf</th><th scope="col">Copies</th><th scope="col">Status</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${books.map((book) => {
        const { availableCopies, totalCopies } = getAvailabilitySummary(book.book_items);
        return `
        <tr>
          <td data-label="Title"><span class="table-primary-text">${escapeHtml(book.title)}</span><br><small>${escapeHtml(book.authors || '')}</small></td>
          <td data-label="ISBN">${escapeHtml(book.isbn || '—')}</td>
          <td data-label="Category">${escapeHtml(book.category || '—')}</td>
          <td data-label="Shelf">${escapeHtml(book.shelf_location || '—')}</td>
          <td data-label="Copies"><span class="status-badge ${availableCopies ? 'is-success' : 'is-warning'}">${availableCopies}/${totalCopies} in</span></td>
          <td data-label="Status">${createStatusBadge(book.book_status)}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-manage-copies="${book.id}">${icon('layers')} Copies</button>
            <button class="button button-ghost button-small" data-edit-book="${book.id}">${icon('pencil')} Edit</button>
            ${book.book_status === 'active'
              ? `<button class="button button-ghost button-small" data-archive-book="${book.id}">${icon('archive')} Archive/ Delete Record</button>`
              : `<button class="button button-ghost button-small" data-restore-book="${book.id}">${icon('archive-restore')} Restore</button>`}
          </td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

inventoryTableContainer.addEventListener('click', (event) => {
  const actionButton = event.target.closest('button');
  if (!actionButton) return;
  const findBook = (bookId) => loadedBooks.find((book) => book.id === bookId);
  if (actionButton.dataset.manageCopies) openCopiesModal(findBook(actionButton.dataset.manageCopies));
  if (actionButton.dataset.editBook) editItemMetadataFlow(actionButton.dataset.editBook);
  if (actionButton.dataset.archiveBook) archiveOrDeleteRecordFlow(findBook(actionButton.dataset.archiveBook));
  if (actionButton.dataset.restoreBook) restoreArchivedRecord(findBook(actionButton.dataset.restoreBook));
});

/* =====================================================================
   Shared book form (2.1 Add New Item and 2.3 Edit Metadata) + "Validate and check"
   ===================================================================== */
function renderBookFormHtml(book, { isNewItem }) {
  const fieldValue = (fieldName) => escapeHtml(book[fieldName] ?? '');
  const errorSlot = (fieldName) => `<span class="form-error" data-error-for="${fieldName}" hidden></span>`;
  return `
    <div id="book-form-message" aria-live="assertive"></div>
    <form id="book-form" class="form-grid has-two-columns" novalidate>
      <div class="form-field spans-full">
        <label class="form-label" for="book-isbn-input">ISBN</label>
        <div class="input-with-button">
          <input class="form-input" id="book-isbn-input" name="isbn" value="${fieldValue('isbn')}" inputmode="numeric" placeholder="10 or 13 digits">
          <button type="button" class="button button-accent" id="fetch-isbn-button">${icon('sparkles')} Fetch from Google Books</button>
        </div>${errorSlot('isbn')}
      </div>
      <div class="form-field spans-full"><label class="form-label" for="book-title-input">Title <span class="required-marker">*</span></label>
        <input class="form-input" id="book-title-input" name="title" value="${fieldValue('title')}" required>${errorSlot('title')}</div>
      <div class="form-field spans-full"><label class="form-label" for="book-authors-input">Author(s)</label>
        <input class="form-input" id="book-authors-input" name="authors" value="${fieldValue('authors')}"></div>
      <div class="form-field"><label class="form-label" for="book-publisher-input">Publisher</label>
        <input class="form-input" id="book-publisher-input" name="publisher" value="${fieldValue('publisher')}"></div>
      <div class="form-field"><label class="form-label" for="book-year-input">Year published</label>
        <input class="form-input" id="book-year-input" name="published_year" value="${fieldValue('published_year')}" inputmode="numeric" maxlength="4">${errorSlot('published_year')}</div>
      <div class="form-field"><label class="form-label" for="book-category-input">Category</label>
        <input class="form-input" id="book-category-input" name="category" value="${fieldValue('category')}" list="category-suggestions"></div>
      <div class="form-field"><label class="form-label" for="book-pages-input">Pages</label>
        <input class="form-input" id="book-pages-input" name="page_count" value="${fieldValue('page_count')}" type="number" min="1">${errorSlot('page_count')}</div>
      <div class="form-field"><label class="form-label" for="book-shelf-input">Shelf location <span class="required-marker">*</span></label>
        <input class="form-input" id="book-shelf-input" name="shelf_location" value="${fieldValue('shelf_location')}" placeholder="Level 1 · Shelf A3" required>${errorSlot('shelf_location')}</div>
      ${isNewItem ? `<div class="form-field"><label class="form-label" for="book-copies-input">Number of copies</label>
        <input class="form-input" id="book-copies-input" name="number_of_copies" type="number" min="0" max="50" value="1">${errorSlot('number_of_copies')}</div>` : '<div></div>'}
      <div class="form-field spans-full"><label class="form-label" for="book-cover-input">Cover image URL</label>
        <div class="cluster" style="flex-wrap:nowrap;align-items:flex-start">
          <input class="form-input" id="book-cover-input" name="cover_image_url" value="${fieldValue('cover_image_url')}">
          <div class="book-cover" id="book-cover-preview" style="width:52px;flex-shrink:0;border-radius:6px">${renderBookCover(book.title ? book : { title: '' })}</div>
        </div>${errorSlot('cover_image_url')}</div>
      <div class="form-field spans-full"><label class="form-label" for="book-description-input">Description</label>
        <textarea class="form-textarea" id="book-description-input" name="description">${fieldValue('description')}</textarea></div>
    </form>`;
}

/** Google Books lookup fills the form from the ISBN */
function attachGoogleBooksLookup(modalElement) {
  const bookForm = modalElement.querySelector('#book-form');
  const coverInput = modalElement.querySelector('#book-cover-input');
  coverInput.addEventListener('change', () => {
    modalElement.querySelector('#book-cover-preview').innerHTML = renderBookCover({ title: 'Cover', cover_image_url: coverInput.value });
  });
  const fetchMetadataIntoForm = async () => {
    const fetchButton = modalElement.querySelector('#fetch-isbn-button');
    setButtonLoading(fetchButton, true, 'Fetching…');
    try {
      const bookMetadata = await fetchBookMetadataByIsbn(bookForm.elements.isbn.value);
      if (!bookMetadata) throw new Error('Google Books has no record for this ISBN. Please enter the details by hand.');
      ['isbn', 'title', 'authors', 'publisher', 'published_year', 'category', 'page_count', 'cover_image_url', 'description']
        .forEach((fieldName) => { if (bookMetadata[fieldName]) bookForm.elements[fieldName].value = bookMetadata[fieldName]; });
      coverInput.dispatchEvent(new Event('change'));
      showToast('Book details fetched from Google Books.');
    } catch (fetchError) {
      showToast(getErrorMessage(fetchError), 'error');
    } finally {
      setButtonLoading(fetchButton, false);
    }
  };
  modalElement.querySelector('#fetch-isbn-button').addEventListener('click', fetchMetadataIntoForm);
  return fetchMetadataIntoForm;
}

/** Step: Validate and check — returns { validationErrors, bookRecord } */
async function validateAndCheckBookMetadata(formValues, { existingBookId = null, isNewItem }) {
  const validationErrors = {};
  const currentYear = new Date().getFullYear();
  if (!formValues.title || formValues.title.length < 2) validationErrors.title = 'Enter the title.';
  if (!formValues.shelf_location) validationErrors.shelf_location = 'Enter the shelf location, e.g. Level 1 · Shelf A3.';
  if (formValues.isbn && !isValidIsbn(formValues.isbn)) validationErrors.isbn = 'ISBN must have 10 or 13 digits.';
  if (formValues.published_year && !(/^\d{4}$/.test(formValues.published_year) && Number(formValues.published_year) <= currentYear + 1)) {
    validationErrors.published_year = `Enter a 4-digit year up to ${currentYear + 1}.`;
  }
  if (formValues.page_count && !(Number.isInteger(Number(formValues.page_count)) && Number(formValues.page_count) > 0)) validationErrors.page_count = 'Pages must be a whole number above 0.';
  if (formValues.cover_image_url && !/^https?:\/\//i.test(formValues.cover_image_url)) validationErrors.cover_image_url = 'The cover URL must start with http:// or https://';
  if (isNewItem && !(Number(formValues.number_of_copies) >= 0 && Number(formValues.number_of_copies) <= 50)) validationErrors.number_of_copies = 'Copies must be between 0 and 50.';

  // Check: the ISBN must not belong to another book
  if (formValues.isbn && !validationErrors.isbn) {
    let duplicateQuery = supabaseClient.from('books').select('id, title').eq('isbn', normaliseIsbn(formValues.isbn));
    if (existingBookId) duplicateQuery = duplicateQuery.neq('id', existingBookId);
    const { data: duplicateBooks } = await duplicateQuery;
    if (duplicateBooks?.length) validationErrors.isbn = `This ISBN already belongs to "${duplicateBooks[0].title}".`;
  }

  const bookRecord = {
    isbn: formValues.isbn ? normaliseIsbn(formValues.isbn) : null,
    title: formValues.title,
    authors: formValues.authors || null,
    publisher: formValues.publisher || null,
    published_year: formValues.published_year || null,
    category: formValues.category || null,
    page_count: formValues.page_count ? Number(formValues.page_count) : null,
    shelf_location: formValues.shelf_location,
    cover_image_url: formValues.cover_image_url || null,
    description: formValues.description || null,
  };
  return { validationErrors, bookRecord };
}

/* =====================================================================
   Flowchart 2.1 Staff — Add New Item
   Select "Add New Item" → Displays New Catalog Entry Form → Enter book metadata → Validate and check
   → Decision: Input valid?
       Yes → Update new item and status → Display item added message → End
       No  → Display Validation Error → End   (this attempt ends; the form stays open so staff can start again)
   ===================================================================== */
async function addNewItemFlow(prefilledIsbn = '') {
  // Output: Displays New Catalog Entry Form
  const { modalElement, closeModal } = openModal({
    title: 'New Catalog Entry',
    isWide: true,
    bodyHtml: renderBookFormHtml({ isbn: prefilledIsbn }, { isNewItem: true }),
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" id="save-new-item-button">Add item</button>`,
  });
  const fetchMetadataIntoForm = attachGoogleBooksLookup(modalElement);
  if (prefilledIsbn) fetchMetadataIntoForm();
  const bookForm = modalElement.querySelector('#book-form');
  const messageElement = modalElement.querySelector('#book-form-message');

  modalElement.querySelector('#save-new-item-button').addEventListener('click', async (event) => {
    const saveButton = event.currentTarget;
    // Input: Enter book metadata
    const formValues = getFormValues(bookForm);

    // Step: Validate and check
    setButtonLoading(saveButton, true, 'Checking…');
    const { validationErrors, bookRecord } = await validateAndCheckBookMetadata(formValues, { isNewItem: true });
    showFieldValidationErrors(bookForm, validationErrors);

    // Step: Decision - Input valid?
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → End
      setButtonLoading(saveButton, false);
      messageElement.innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Validation error: please fix the highlighted fields, then click "Add item" again.</p></div>`;
      refreshIcons();
      return;
    }

    // Yes → Update new item and status (title is "active"; each new copy is "available")
    setButtonLoading(saveButton, true, 'Adding…');
    try {
      const { data: newBook, error } = await supabaseClient.from('books').insert({ ...bookRecord, book_status: 'active' }).select('id').single();
      if (error) throw error;
      await createBookCopies(newBook.id, Number(formValues.number_of_copies || 0));
      // Output: Display item added message → End
      closeModal();
      showToast(`Item added: "${bookRecord.title}" with ${Number(formValues.number_of_copies || 0)} copy(ies).`);
      await loadCategoryOptions();
      searchInventoryFlow();
    } catch (saveError) {
      setButtonLoading(saveButton, false);
      showToast(getErrorMessage(saveError), 'error');
    }
  });
}
document.getElementById('add-new-item-button').addEventListener('click', () => addNewItemFlow());

/* =====================================================================
   Flowchart 2.3 Staff — Edit item metadata
   Select specific item, click "Edit" → Retrieve item details → [loop] Display pre-filled Edit Metadata Form
   → Modifies fields and click "Update" → Decision: All details valid?
       No  → Display Validation Error → back to the pre-filled form
       Yes → Update Metadata → Display Metadata update message → End
   ===================================================================== */
async function editItemMetadataFlow(bookId) {
  // Step: Retrieve item details
  const { data: book, error } = await supabaseClient.from('books').select(BOOK_FIELDS_WITH_COPIES).eq('id', bookId).single();
  if (error) return showToast(getErrorMessage(error), 'error');

  // Output: Display pre-filled Edit Metadata Form
  const { modalElement, closeModal } = openModal({
    title: `Edit Metadata — ${book.title}`,
    isWide: true,
    bodyHtml: renderBookFormHtml(book, { isNewItem: false }),
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="book-form" id="update-metadata-button">Update</button>`,
    onClose: () => editFormWaiter.cancel(),
  });
  attachGoogleBooksLookup(modalElement);
  const bookForm = modalElement.querySelector('#book-form');
  const messageElement = modalElement.querySelector('#book-form-message');
  const updateButton = modalElement.querySelector('#update-metadata-button');
  const editFormWaiter = createFormSubmissionWaiter(bookForm);

  // Backward arrow "Display Validation Error → Display pre-filled Edit Metadata Form" → this while loop
  while (true) {
    // Input: Modifies fields and click "Update"
    const formValues = await editFormWaiter.nextSubmission();
    if (formValues === null) return; // closed → End

    // Step: Decision - All details valid?
    setButtonLoading(updateButton, true, 'Checking…');
    const { validationErrors, bookRecord } = await validateAndCheckBookMetadata(formValues, { existingBookId: book.id, isNewItem: false });
    showFieldValidationErrors(bookForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to the pre-filled form
      setButtonLoading(updateButton, false);
      messageElement.innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Validation error: please fix the highlighted fields.</p></div>`;
      refreshIcons();
      continue;
    }

    // Yes → Update Metadata
    setButtonLoading(updateButton, true, 'Updating…');
    const { error: updateError } = await supabaseClient.from('books').update(bookRecord).eq('id', book.id);
    setButtonLoading(updateButton, false);
    if (updateError) { showToast(getErrorMessage(updateError), 'error'); continue; }

    // Output: Display Metadata update message → End
    closeModal();
    showToast(`Metadata updated for "${bookRecord.title}".`);
    await loadCategoryOptions();
    searchInventoryFlow();
    return;
  }
}

/* ---------------- Copies (book_items) ---------------- */

/** Next barcode number, e.g. LIB-0042 → 43 */
async function getNextBarcodeNumber() {
  const { data } = await supabaseClient.from('book_items').select('item_barcode').like('item_barcode', 'LIB-%')
    .order('item_barcode', { ascending: false }).limit(1);
  return data?.length ? Number(data[0].item_barcode.replace('LIB-', '')) + 1 : 1;
}

async function createBookCopies(bookId, numberOfCopies) {
  if (numberOfCopies < 1) return;
  const firstBarcodeNumber = await getNextBarcodeNumber();
  const newCopies = Array.from({ length: numberOfCopies }, (_, copyIndex) => ({
    book_id: bookId, item_barcode: `LIB-${String(firstBarcodeNumber + copyIndex).padStart(4, '0')}`, item_condition: 'new',
  }));
  const { error } = await supabaseClient.from('book_items').insert(newCopies);
  if (error) throw error;
}

async function openCopiesModal(book) {
  const { modalElement } = openModal({ title: `Copies of "${book.title}"`, isWide: true, bodyHtml: renderLoadingState() });
  const modalBody = modalElement.querySelector('.modal-body');

  async function renderCopies() {
    const { data: bookItems } = await supabaseClient.from('book_items').select('*').eq('book_id', book.id).order('item_barcode');
    modalBody.innerHTML = `
      <div class="cluster-between" style="margin-bottom:0.75rem">
        <p class="text-muted" style="margin:0">Shelf: <strong>${escapeHtml(book.shelf_location || '—')}</strong></p>
        <button class="button button-primary button-small" id="add-copy-button">${icon('plus')} Add copy</button>
      </div>
      ${bookItems.length ? `
      <table class="data-table is-responsive">
        <thead><tr><th>Barcode</th><th>Status</th><th>Condition</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
        <tbody>${bookItems.map((bookItem) => {
          const isSystemManaged = ['borrowed', 'on_hold'].includes(bookItem.item_status);
          return `
          <tr data-item-id="${bookItem.id}">
            <td data-label="Barcode" class="table-primary-text">${escapeHtml(bookItem.item_barcode)}</td>
            <td data-label="Status">
              ${isSystemManaged ? `${createStatusBadge(bookItem.item_status)}<br><small>Managed by circulation desk</small>` : `
              <label class="visually-hidden" for="status-${bookItem.id}">Status of ${escapeHtml(bookItem.item_barcode)}</label>
              <select class="form-select" id="status-${bookItem.id}" data-item-field="item_status" style="min-height:36px">
                ${STAFF_EDITABLE_ITEM_STATUSES.map((itemStatus) => `<option value="${itemStatus}" ${itemStatus === bookItem.item_status ? 'selected' : ''}>${itemStatus}</option>`).join('')}
              </select>`}
            </td>
            <td data-label="Condition">
              <label class="visually-hidden" for="condition-${bookItem.id}">Condition of ${escapeHtml(bookItem.item_barcode)}</label>
              <select class="form-select" id="condition-${bookItem.id}" data-item-field="item_condition" style="min-height:36px">
                ${['new', 'good', 'fair', 'poor'].map((itemCondition) => `<option ${itemCondition === bookItem.item_condition ? 'selected' : ''}>${itemCondition}</option>`).join('')}
              </select>
            </td>
            <td class="table-actions">${isSystemManaged ? '' : `<button class="button button-ghost button-small" data-delete-copy="${bookItem.id}" aria-label="Delete copy ${escapeHtml(bookItem.item_barcode)}">${icon('trash-2')}</button>`}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>` : renderEmptyState({ iconName: 'layers', title: 'No copies yet' })}`;
    refreshIcons();
  }
  await renderCopies();

  // Inline edits save immediately
  modalBody.addEventListener('change', async (event) => {
    const fieldName = event.target.dataset.itemField;
    if (!fieldName) return;
    const itemId = event.target.closest('tr').dataset.itemId;
    const { error } = await supabaseClient.from('book_items').update({ [fieldName]: event.target.value }).eq('id', itemId);
    if (error) return showToast(getErrorMessage(error), 'error');
    showToast('Copy updated.');
    searchInventoryFlow();
  });

  modalBody.addEventListener('click', async (event) => {
    if (event.target.closest('#add-copy-button')) {
      try { await createBookCopies(book.id, 1); showToast('Copy added.'); await renderCopies(); searchInventoryFlow(); }
      catch (addError) { showToast(getErrorMessage(addError), 'error'); }
    }
    const deleteButton = event.target.closest('[data-delete-copy]');
    if (deleteButton) {
      if (!(await confirmAction({ title: 'Delete this copy?', message: 'Copies with borrowing history cannot be deleted — set them to "archived" instead.', confirmLabel: 'Delete', isDanger: true }))) return;
      const { error } = await supabaseClient.from('book_items').delete().eq('id', deleteButton.dataset.deleteCopy);
      if (error) return showToast(/foreign key/i.test(error.message) ? 'This copy has borrowing history. Set its status to "archived" instead.' : getErrorMessage(error), 'error');
      showToast('Copy deleted.', 'information');
      await renderCopies();
      searchInventoryFlow();
    }
  });
}


/* =====================================================================
   Flowchart 2.4 Staff — Archive / Delete Record
   Click "Archive/ Delete Record" → Decision: Item have active borrowings or reservations?
       Yes → Display unable to archive message → End
       No  → Display delete confirmation → Click "Confirm" → Update item status → Display item archived message → End
   ===================================================================== */
async function archiveOrDeleteRecordFlow(book) {
  // Step: Decision - Item have active borrowings or reservations?
  const { data: activityCheck, error } = await supabaseClient.rpc('check_active_borrowings_or_reservations', { p_book_id: book.id });
  if (error) return showToast(getErrorMessage(error), 'error');

  if (activityCheck.has_active_borrowings_or_reservations) {
    // Yes → Display unable to archive message → End
    return showToast(`Unable to archive "${book.title}": it has ${activityCheck.active_borrowing_count} active borrowing(s) and ${activityCheck.active_reservation_count} active reservation(s).`, 'error');
  }

  // No → Display delete confirmation → Click "Confirm"
  const isConfirmed = await confirmAction({
    title: 'Archive / delete this record?',
    message: `"${book.title}" will be removed from the catalog and its copies archived. Its borrowing history is kept.`,
    confirmLabel: 'Confirm', isDanger: true,
  });
  if (!isConfirmed) return; // not confirmed → End without changes

  // Step: Update item status (the database re-checks for active borrowings/reservations first)
  const { error: archiveError } = await supabaseClient.rpc('archive_book_record', { p_book_id: book.id });
  if (archiveError) return showToast(getErrorMessage(archiveError), 'error');

  // Output: Display item archived message → End
  showToast(`Item archived: "${book.title}".`);
  searchInventoryFlow();
}

/** Bring an archived title back to the catalog (separate from flowchart 2.4) */
async function restoreArchivedRecord(book) {
  const { error } = await supabaseClient.from('books').update({ book_status: 'active' }).eq('id', book.id);
  if (error) return showToast(getErrorMessage(error), 'error');
  showToast(`"${book.title}" restored to the catalog. Set its copies back to "available" under Copies.`);
  searchInventoryFlow();
}

/* =====================================================================
   Start
   ===================================================================== */
inventorySearchForm.addEventListener('submit', (event) => { event.preventDefault(); searchInventoryFlow(); });
categorySelect.addEventListener('change', searchInventoryFlow);
statusSelect.addEventListener('change', searchInventoryFlow);

await loadCategoryOptions();
await searchInventoryFlow();

// Deep links: ?add=1, ?isbn=978… (from an approved purchase request), ?book=<id>
const urlParameters = new URLSearchParams(window.location.search);
if (urlParameters.get('add')) addNewItemFlow();
if (urlParameters.get('isbn')) addNewItemFlow(urlParameters.get('isbn'));
if (urlParameters.get('book')) editItemMetadataFlow(urlParameters.get('book'));

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'inventory', tableNames: ['books', 'book_items'], onChange: searchInventoryFlow });
```

## `js/pages/shared/catalog-page.js`

```javascript
/**
 * Module 2 — Catalogue Dashboard (catalog search). Implements:
 *   2.2 Student  Search: Select filter and enter keywords → Retrieve item details → Any matching item found?
 *                  Yes → Display list of matching books with details → Select specific item → Display item details → End
 *                  No  → Display "No results found" → Acquisition Request button → End
 *   2.3 Student  Report Error/ Feedback: Display Item Error Report modal → [loop] Enter details and Submit
 *                  → Feedback form complete? No → Display describe error message → back | Yes → Update report → message
 *   2.1 Student  starts here too: Select "Request a Book" (button in the header) → requests page
 * M2 — Catalog search with availability & shelf location.
 * Students: wishlist, reserve (when all copies are out), report an error.
 * Staff: see every copy's barcode/status and jump to the inventory editor.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { showFieldValidationErrors } from '../../core/user-account-service.js';
import {
  addBookToWishlist, BOOK_FIELDS_WITH_COPIES, cleanSearchText, ERROR_REPORT_CATEGORIES, fetchWishlistBookIds,
  getAvailabilitySummary, removeBookFromWishlist, renderAvailabilityBadge, renderBookCover,
} from '../../core/catalog-helpers.js';
import {
  createStatusBadge, debounce, escapeHtml, getErrorMessage, icon, openModal, refreshIcons,
  renderEmptyState, renderLoadingState, setButtonLoading, showToast, createFormSubmissionWaiter,
} from '../../core/user-interface-helpers.js';

const userProfile = await startProtectedPage({ activePageKey: 'catalog', pageTitle: 'Catalog' });
const isStaffUser = isStaffProfile(userProfile);
document.getElementById('request-book-button').hidden = isStaffUser;

const searchInput = document.getElementById('catalog-search-input');
const categorySelect = document.getElementById('category-filter-select');
const availabilitySelect = document.getElementById('availability-filter-select');
const sortOrderSelect = document.getElementById('sort-order-select');
const bookGridElement = document.getElementById('catalog-book-grid');

let loadedBooks = [];
let wishlistBookIds = new Set();
let reservedBookIds = new Set(); // books this student already has a waiting/ready reservation for

searchInput.value = new URLSearchParams(window.location.search).get('search') || '';

/* ---------- Load the category list once ---------- */
async function loadCategoryOptions() {
  const { data } = await supabaseClient.from('books').select('category').eq('book_status', 'active');
  const categories = [...new Set((data || []).map((book) => book.category).filter(Boolean))].sort();
  categorySelect.insertAdjacentHTML('beforeend', categories.map((category) => `<option>${escapeHtml(category)}</option>`).join(''));
}

async function loadStudentState() {
  if (isStaffUser) return;
  wishlistBookIds = await fetchWishlistBookIds(userProfile.id);
  const { data } = await supabaseClient.from('reservations').select('book_id')
    .eq('user_id', userProfile.id).in('reservation_status', ['waiting', 'ready_for_pickup']);
  reservedBookIds = new Set((data || []).map((reservation) => reservation.book_id));
}

/* ---------- Search query (server side), availability filter (client side) ---------- */
/** Flowchart 2.2 Student — one search pass (each new filter/keyword starts the flow again) */
async function loadBooks() {
  bookGridElement.innerHTML = renderLoadingState('Retrieving item details…');
  // Input: Select filter and enter keywords
  const searchText = cleanSearchText(searchInput.value);

  // Step: Retrieve item details

  let booksQuery = supabaseClient.from('books').select(BOOK_FIELDS_WITH_COPIES).eq('book_status', 'active').limit(120);
  if (searchText) booksQuery = booksQuery.or(`title.ilike.%${searchText}%,authors.ilike.%${searchText}%,isbn.ilike.%${searchText.replace(/-/g, '')}%`);
  if (categorySelect.value) booksQuery = booksQuery.eq('category', categorySelect.value);
  if (sortOrderSelect.value === 'newest') booksQuery = booksQuery.order('created_at', { ascending: false });
  else if (sortOrderSelect.value === 'published') booksQuery = booksQuery.order('published_year', { ascending: false });
  else booksQuery = booksQuery.order('title');

  const { data, error } = await booksQuery;
  if (error) {
    bookGridElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Search failed', message: getErrorMessage(error) });
    refreshIcons();
    return;
  }

  loadedBooks = data.filter((book) => {
    const { availableCopies } = getAvailabilitySummary(book.book_items);
    if (availabilitySelect.value === 'available') return availableCopies > 0;
    if (availabilitySelect.value === 'on_loan') return availableCopies === 0;
    return true;
  });
  renderBookGrid();
}

function renderBookGrid() {
  document.getElementById('catalog-result-count').textContent = `${loadedBooks.length} book(s) found`;
  // Step: Decision - Any matching item found?
  if (!loadedBooks.length) {
    // No → Display "No results found" → Acquisition Request button → End
    bookGridElement.innerHTML = renderEmptyState({
      iconName: 'search-x', title: 'No results found',
      message: isStaffUser ? 'Try a different keyword.' : "Can't find it? Ask the library to buy it.",
      actionHtml: isStaffUser ? '' : `<a class="button button-primary button-small" href="../student/requests-and-reports.html?new=1&title=${encodeURIComponent(searchInput.value.trim())}">${icon('book-plus')} Acquisition Request</a>`,
    });
    refreshIcons();
    return;
  }

  // Yes → Display list of matching books with details (selecting one → Display item details, see openBookDetail)

  bookGridElement.innerHTML = loadedBooks.map((book) => `
    <article class="book-card">
      <div class="book-cover">
        ${renderBookCover(book)}
        ${isStaffUser ? '' : `
          <button type="button" class="wishlist-toggle" data-wishlist-book="${book.id}" aria-pressed="${wishlistBookIds.has(book.id)}"
                  aria-label="${wishlistBookIds.has(book.id) ? 'Remove from' : 'Save to'} wishlist: ${escapeHtml(book.title)}">${icon('heart')}</button>`}
      </div>
      <button type="button" class="book-card-button" data-open-book="${book.id}" aria-label="View details for ${escapeHtml(book.title)}">
        <div class="book-card-body">
          <h3 class="book-card-title">${escapeHtml(book.title)}</h3>
          <p class="book-card-author">${escapeHtml(book.authors || 'Unknown author')}</p>
          <p class="book-card-author">${icon('map-pin').replace('<i ', '<i style="width:12px;height:12px;vertical-align:-1px" ')} ${escapeHtml(book.shelf_location || 'Ask at counter')}</p>
          <div class="book-card-footer">${renderAvailabilityBadge(book.book_items)}</div>
        </div>
      </button>
    </article>`).join('');
  refreshIcons();
}

/* ---------- Wishlist toggle & open detail ---------- */
bookGridElement.addEventListener('click', async (event) => {
  const wishlistButton = event.target.closest('[data-wishlist-book]');
  const openBookButton = event.target.closest('[data-open-book]');
  if (wishlistButton) await toggleWishlist(wishlistButton.dataset.wishlistBook);
  if (openBookButton) openBookDetail(loadedBooks.find((book) => book.id === openBookButton.dataset.openBook));
});

async function toggleWishlist(bookId) {
  try {
    if (wishlistBookIds.has(bookId)) {
      await removeBookFromWishlist(userProfile.id, bookId);
      wishlistBookIds.delete(bookId);
      showToast('Removed from your wishlist.', 'information');
    } else {
      await addBookToWishlist(userProfile.id, bookId);
      wishlistBookIds.add(bookId);
      showToast('Saved to your wishlist.');
    }
    renderBookGrid();
  } catch (wishlistError) {
    showToast(getErrorMessage(wishlistError), 'error');
  }
}

/* ---------- Book detail modal ---------- */
function openBookDetail(book) {
  const availabilitySummary = getAvailabilitySummary(book.book_items);
  const canReserve = !isStaffUser && availabilitySummary.availableCopies === 0
    && (availabilitySummary.borrowedCopies + availabilitySummary.holdCopies) > 0 && !reservedBookIds.has(book.id);

  const copiesHtml = isStaffUser
    ? `<table class="data-table" style="margin-top:0.5rem"><thead><tr><th>Barcode</th><th>Status</th><th>Condition</th></tr></thead>
        <tbody>${book.book_items.map((bookItem) => `<tr><td>${escapeHtml(bookItem.item_barcode)}</td><td>${createStatusBadge(bookItem.item_status)}</td><td>${escapeHtml(bookItem.item_condition)}</td></tr>`).join('')}</tbody></table>`
    : `<p style="margin:0.25rem 0 0">${availabilitySummary.availableCopies} available · ${availabilitySummary.borrowedCopies} on loan · ${availabilitySummary.holdCopies} on hold</p>`;

  let studentActionsHtml = '';
  if (!isStaffUser) {
    if (reservedBookIds.has(book.id)) studentActionsHtml += `<span class="status-badge is-warning">You have reserved this book</span>`;
    else if (canReserve) studentActionsHtml += `<button class="button button-primary" id="reserve-book-button">${icon('bookmark-plus')} Reserve</button>`;
    else if (availabilitySummary.availableCopies) studentActionsHtml += `<span class="status-badge is-success">On the shelf — borrow it at the counter</span>`;
    studentActionsHtml += `
      <button class="button button-secondary" id="detail-wishlist-button">${icon('heart')} ${wishlistBookIds.has(book.id) ? 'Remove from wishlist' : 'Save to wishlist'}</button>
      <button class="button button-ghost" id="report-error-button">${icon('flag')} Report Error/ Feedback</button>`;
  }

  const { modalElement, closeModal } = openModal({
    title: book.title,
    isWide: true,
    bodyHtml: `
      <div class="book-detail">
        <div class="book-cover">${renderBookCover(book)}</div>
        <div>
          <p class="text-muted" style="margin-bottom:0.75rem">${escapeHtml(book.authors || 'Unknown author')}</p>
          <dl class="detail-list">
            <dt>Shelf</dt><dd><strong>${escapeHtml(book.shelf_location || 'Ask at counter')}</strong></dd>
            <dt>ISBN</dt><dd>${escapeHtml(book.isbn || '—')}</dd>
            <dt>Publisher</dt><dd>${escapeHtml(book.publisher || '—')}${book.published_year ? `, ${escapeHtml(book.published_year)}` : ''}</dd>
            <dt>Category</dt><dd>${escapeHtml(book.category || '—')}</dd>
            ${book.page_count ? `<dt>Pages</dt><dd>${book.page_count}</dd>` : ''}
            <dt>Availability</dt><dd>${renderAvailabilityBadge(book.book_items)}</dd>
          </dl>
          ${copiesHtml}
          ${book.description ? `<p style="margin-top:1rem;font-size:0.92rem">${escapeHtml(book.description)}</p>` : ''}
        </div>
      </div>`,
    footerHtml: isStaffUser
      ? `<a class="button button-primary" href="../staff/inventory.html?book=${book.id}">${icon('pencil')} Manage in inventory</a>`
      : studentActionsHtml,
  });

  modalElement.querySelector('#reserve-book-button')?.addEventListener('click', async (event) => {
    setButtonLoading(event.currentTarget, true, 'Reserving…');
    const { error } = await supabaseClient.rpc('reserve_book', { p_book_id: book.id });
    if (error) { setButtonLoading(event.currentTarget, false); return showToast(getErrorMessage(error), 'error'); }
    reservedBookIds.add(book.id);
    closeModal();
    showToast("Reserved! We'll hold a copy for you when one is returned.");
  });
  modalElement.querySelector('#detail-wishlist-button')?.addEventListener('click', async () => { closeModal(); await toggleWishlist(book.id); });
  modalElement.querySelector('#report-error-button')?.addEventListener('click', () => { closeModal(); openErrorReportModal(book); });
}

/* =====================================================================
   Flowchart 2.3 Student — Report Error/ Feedback
   Select "Report Error/ Feedback" → Display Item Error Report modal → [loop] Enter details and Submit
   → Decision: Feedback form complete?
       No  → Display describe error message → back to "Enter details and Submit"
       Yes → Update report → Display report update message → End
   ===================================================================== */
async function openErrorReportModal(book) {
  // Output: Display Item Error Report modal
  const { modalElement, closeModal } = openModal({
    title: 'Item Error Report',
    bodyHtml: `
      <p class="text-muted">About: <strong>${escapeHtml(book.title)}</strong> (${escapeHtml(book.shelf_location || 'no shelf')})</p>
      <form id="error-report-form" class="form-grid" novalidate>
        <div class="form-field"><label class="form-label" for="report-category-select">What's wrong?</label>
          <select class="form-select" id="report-category-select" name="report_category">
            <option value="">Choose a problem type</option>
            ${Object.entries(ERROR_REPORT_CATEGORIES).map(([categoryKey, categoryLabel]) => `<option value="${categoryKey}">${categoryLabel}</option>`).join('')}
          </select><span class="form-error" data-error-for="report_category" hidden></span></div>
        <div class="form-field"><label class="form-label" for="report-description-input">Describe the error</label>
          <textarea class="form-textarea" id="report-description-input" name="report_description" required placeholder="e.g. Pages 40–52 are torn"></textarea>
          <span class="form-error" data-error-for="report_description" hidden></span></div>
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="error-report-form" id="submit-report-button">Submit</button>`,
    onClose: () => reportFormWaiter.cancel(),
  });
  const reportForm = modalElement.querySelector('#error-report-form');
  const submitButton = modalElement.querySelector('#submit-report-button');
  const reportFormWaiter = createFormSubmissionWaiter(reportForm);

  while (true) {
    // Input: Enter details and Submit
    const reportDetails = await reportFormWaiter.nextSubmission();
    if (reportDetails === null) return; // closed → End

    // Step: Decision - Feedback form complete?
    const incompleteFields = {};
    if (!reportDetails.report_category) incompleteFields.report_category = 'Choose what is wrong.';
    if (reportDetails.report_description.length < 10) incompleteFields.report_description = 'Please describe the error (at least 10 characters).';
    showFieldValidationErrors(reportForm, incompleteFields);
    if (Object.keys(incompleteFields).length) continue; // No → Display describe error message → back to input

    // Yes → Update report
    setButtonLoading(submitButton, true, 'Submitting…');
    const { error } = await supabaseClient.from('item_error_reports').insert({
      user_id: userProfile.id, book_id: book.id, report_category: reportDetails.report_category, report_description: reportDetails.report_description,
    });
    setButtonLoading(submitButton, false);
    if (error) { showToast(getErrorMessage(error), 'error'); continue; }

    // Output: Display report update message → End
    closeModal();
    showToast('Report submitted. Library staff will look into it — track it under Requests & Reports.');
    return;
  }
}

/* ---------- Wire up filters ---------- */
document.getElementById('catalog-filter-form').addEventListener('submit', (event) => { event.preventDefault(); loadBooks(); });
searchInput.addEventListener('input', debounce(loadBooks, 350));
[categorySelect, availabilitySelect, sortOrderSelect].forEach((selectElement) => selectElement.addEventListener('change', loadBooks));

await Promise.all([loadCategoryOptions(), loadStudentState()]);
await loadBooks();

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'catalog', tableNames: ['books', 'book_items', 'wishlist_items', 'reservations'], onChange: async () => { await loadStudentState(); await loadBooks(); } });
```

## `js/pages/student/requests-and-reports-page.js`

```javascript
/**
 * M2 — Student book acquisition requests (with Google Books autofill) and item error reports.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { ERROR_REPORT_CATEGORIES } from '../../core/catalog-helpers.js';
import { fetchBookMetadataByIsbn, isValidIsbn, normaliseIsbn } from '../../core/google-books-service.js';
import { showFieldValidationErrors } from '../../core/user-account-service.js';
import {
  confirmAction, createStatusBadge, escapeHtml, formatDate, getErrorMessage, getFormValues, icon, refreshIcons,
  renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';

const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'requests-and-reports', pageTitle: 'Requests & Reports' });
const { selectTab } = setupTabs(document.getElementById('requests-tabs'));
if (new URLSearchParams(window.location.search).get('tab') === 'reports') selectTab(document.getElementById('reports-tab'));

const requestsListElement = document.getElementById('my-requests-list');
const reportsListElement = document.getElementById('my-reports-list');

/* ---------- My acquisition requests ---------- */
async function loadMyRequests() {
  requestsListElement.innerHTML = renderLoadingState();
  const { data, error } = await supabaseClient.from('acquisition_requests').select('*').eq('user_id', userProfile.id).order('created_at', { ascending: false });
  if (error) { requestsListElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); return refreshIcons(); }
  requestsListElement.innerHTML = data.length ? `<ul class="item-list">${data.map((acquisitionRequest) => `
    <li class="item-list-row" style="align-items:flex-start">
      <span class="item-list-icon">${icon('book-plus')}</span>
      <div class="item-list-content">
        <p class="item-list-title">${escapeHtml(acquisitionRequest.title)}</p>
        <p class="item-list-meta">${escapeHtml(acquisitionRequest.authors || '')}${acquisitionRequest.isbn ? ` · ISBN ${escapeHtml(acquisitionRequest.isbn)}` : ''} · ${formatDate(acquisitionRequest.created_at)}</p>
        ${acquisitionRequest.staff_response ? `<p class="item-list-meta"><strong>Library reply:</strong> ${escapeHtml(acquisitionRequest.staff_response)}</p>` : ''}
      </div>
      <div class="stack" style="gap:0.4rem;align-items:flex-end">
        ${createStatusBadge(acquisitionRequest.request_status)}
        ${acquisitionRequest.request_status === 'pending' ? `<button class="button button-ghost button-small" data-delete-request="${acquisitionRequest.id}">Withdraw</button>` : ''}
      </div>
    </li>`).join('')}</ul>`
    : renderEmptyState({ iconName: 'book-plus', title: 'No requests yet', message: "Can't find a book? Request it with the form." });
  refreshIcons();
}

requestsListElement.addEventListener('click', async (event) => {
  const deleteButton = event.target.closest('[data-delete-request]');
  if (!deleteButton) return;
  if (!(await confirmAction({ title: 'Withdraw request?', message: 'The library will no longer see this request.', confirmLabel: 'Withdraw', isDanger: true }))) return;
  const { error } = await supabaseClient.from('acquisition_requests').delete().eq('id', deleteButton.dataset.deleteRequest);
  if (error) return showToast(getErrorMessage(error), 'error');
  showToast('Request withdrawn.', 'information');
  loadMyRequests();
});

/* ---------- Google Books autofill ---------- */
document.getElementById('request-isbn-lookup-button').addEventListener('click', async (event) => {
  const lookupButton = event.currentTarget;
  setButtonLoading(lookupButton, true, 'Looking up…');
  try {
    const bookMetadata = await fetchBookMetadataByIsbn(document.getElementById('request-isbn-input').value);
    if (!bookMetadata) throw new Error('No book found for that ISBN. Please type the details instead.');
    document.getElementById('request-title-input').value = bookMetadata.title;
    document.getElementById('request-authors-input').value = bookMetadata.authors;
    showToast('Details filled in from Google Books.');
  } catch (lookupError) {
    showToast(getErrorMessage(lookupError), 'error');
  } finally {
    setButtonLoading(lookupButton, false);
  }
});

/* =====================================================================
   Flowchart 2.1 Student — Book Acquisition Request
   Student Select Catalogue Dashboard → Select "Request a Book" → Select "New Acquisition Request"
   → Displays Book Acquisition Request Form → Enter item details → Validate and check
   → Decision: Book exist in catalog?
       Yes → Display Item exist message → Retrieve exist item → End
       No  → Update purchase request and status → Display "Acquisition request submitted" → End
   ===================================================================== */
const acquisitionRequestForm = document.getElementById('acquisition-request-form');
const acquisitionRequestResult = document.getElementById('acquisition-request-result');

function displayBookAcquisitionRequestForm(prefilledTitle = '') {
  // Output: Displays Book Acquisition Request Form
  acquisitionRequestForm.reset();
  acquisitionRequestForm.hidden = false;
  acquisitionRequestResult.innerHTML = '';
  document.getElementById('request-title-input').value = prefilledTitle;
  document.getElementById('request-isbn-input').focus();
}
document.getElementById('new-acquisition-request-button').addEventListener('click', () => displayBookAcquisitionRequestForm());

/** Decision: Book exist in catalog? — same ISBN, or the same title (ignoring case) */
async function findExistingCatalogItem(itemDetails) {
  if (itemDetails.isbn) {
    const { data } = await supabaseClient.from('books').select('id, title, authors, shelf_location, book_status')
      .eq('isbn', normaliseIsbn(itemDetails.isbn)).maybeSingle();
    if (data) return data;
  }
  const { data: sameTitleBooks } = await supabaseClient.from('books').select('id, title, authors, shelf_location, book_status')
    .ilike('title', itemDetails.title.replace(/[%_]/g, '')).limit(1);
  return sameTitleBooks?.[0] || null;
}

acquisitionRequestForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  // Input: Enter item details
  const itemDetails = getFormValues(acquisitionRequestForm);

  // Step: Validate and check
  const validationErrors = {};
  if (!itemDetails.title || itemDetails.title.length < 2) validationErrors.title = 'Enter the book title.';
  if (itemDetails.isbn && !isValidIsbn(itemDetails.isbn)) validationErrors.isbn = 'ISBN must have 10 or 13 digits.';
  showFieldValidationErrors(acquisitionRequestForm, validationErrors);
  if (Object.keys(validationErrors).length) return;

  const submitButton = document.getElementById('submit-request-button');
  setButtonLoading(submitButton, true, 'Checking catalog…');
  try {
    // Step: Decision - Book exist in catalog?
    const existingItem = await findExistingCatalogItem(itemDetails);
    if (existingItem) {
      // Yes → Display Item exist message → Retrieve exist item → End
      acquisitionRequestForm.hidden = true;
      acquisitionRequestResult.innerHTML = `
        <div class="notice is-warning">${icon('info')}<div>
          <p><strong>This item already exists in the catalog.</strong></p>
          <p>${escapeHtml(existingItem.title)}${existingItem.authors ? ` — ${escapeHtml(existingItem.authors)}` : ''}</p>
          <p>Shelf: ${escapeHtml(existingItem.shelf_location || 'ask at the counter')}${existingItem.book_status === 'archived' ? ' (archived — ask staff)' : ''}</p>
          <a class="button button-secondary button-small" style="margin-top:0.5rem" href="../shared/catalog.html?search=${encodeURIComponent(existingItem.title)}">${icon('search')} View item in catalog</a>
        </div></div>`;
      refreshIcons();
      showToast('Item exists in the catalog.', 'information');
      return;
    }

    // No → Update purchase request and status (status starts as "pending")
    const { error } = await supabaseClient.from('acquisition_requests').insert({
      user_id: userProfile.id,
      isbn: itemDetails.isbn ? normaliseIsbn(itemDetails.isbn) : null,
      title: itemDetails.title,
      authors: itemDetails.authors || null,
      request_reason: itemDetails.request_reason || null,
      request_status: 'pending',
    });
    if (error) throw error;

    // Output: Display "Acquisition request submitted" → End
    acquisitionRequestForm.hidden = true;
    acquisitionRequestResult.innerHTML = `<div class="notice is-success">${icon('circle-check')}<p><strong>Acquisition request submitted.</strong> You'll see the library's reply in "My requests".</p></div>`;
    refreshIcons();
    showToast('Acquisition request submitted.');
    loadMyRequests();
  } catch (requestError) {
    showToast(getErrorMessage(requestError), 'error');
  } finally {
    setButtonLoading(submitButton, false);
  }
});

/* ---------- My error reports ---------- */
async function loadMyReports() {
  reportsListElement.innerHTML = renderLoadingState();
  const { data, error } = await supabaseClient.from('item_error_reports').select('*, books(title)').eq('user_id', userProfile.id).order('created_at', { ascending: false });
  if (error) { reportsListElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); return refreshIcons(); }
  reportsListElement.innerHTML = data.length ? `<ul class="item-list">${data.map((errorReport) => `
    <li class="item-list-row" style="align-items:flex-start">
      <span class="item-list-icon">${icon('flag')}</span>
      <div class="item-list-content">
        <p class="item-list-title">${escapeHtml(errorReport.books?.title || 'General report')} — ${escapeHtml(ERROR_REPORT_CATEGORIES[errorReport.report_category])}</p>
        <p class="item-list-meta">${escapeHtml(errorReport.report_description)} · ${formatDate(errorReport.created_at)}</p>
        ${errorReport.staff_response ? `<p class="item-list-meta"><strong>Library reply:</strong> ${escapeHtml(errorReport.staff_response)}</p>` : ''}
      </div>
      ${createStatusBadge(errorReport.report_status)}
    </li>`).join('')}</ul>`
    : renderEmptyState({ iconName: 'flag', title: 'No reports', message: 'Spot a problem with a book? Report it from its catalog page.' });
  refreshIcons();
}

refreshIcons();
loadMyRequests();
loadMyReports();

// Arrived from the catalog's "Request a Book" / "Acquisition Request" button → open the form straight away
const requestUrlParameters = new URLSearchParams(window.location.search);
if (requestUrlParameters.get('new')) displayBookAcquisitionRequestForm(requestUrlParameters.get('title') || '');

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'my-requests', tableNames: ['acquisition_requests', 'item_error_reports'], onChange: () => Promise.all([loadMyRequests(), loadMyReports()]) });
```

## `js/pages/student/wishlist-page.js`

```javascript
/**
 * Module 2 — Saved List (flowchart 2.4 Student).
 * Student Select saved list in Catalogue Dashboard → Retrieve saved item and item details → Display saved item list
 * → Click "Remove" icon of specific item → Display confirmation prompt → Decision: Confirm delete from saved list?
 *     Yes → Update item deleted from saved list → Display item removed message → End
 *     No  → Display "Account Deletion Error" (as drawn; shown as "removal cancelled") → End
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { getAvailabilitySummary, removeBookFromWishlist, renderAvailabilityBadge, renderBookCover } from '../../core/catalog-helpers.js';
import {
  confirmAction, escapeHtml, formatDate, getErrorMessage, icon, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, showToast,
} from '../../core/user-interface-helpers.js';

// Start → Student Select saved list in Catalogue Dashboard
const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'wishlist', pageTitle: 'Saved List' });
const wishlistContainer = document.getElementById('wishlist-container');

async function loadWishlist() {
  // Step: Retrieve saved item and item details
  wishlistContainer.innerHTML = renderLoadingState();
  const { data: wishlistItems, error } = await supabaseClient.from('wishlist_items')
    .select('created_at, books(id, title, authors, cover_image_url, shelf_location, book_items(item_status))')
    .eq('user_id', userProfile.id).order('created_at', { ascending: false });

  if (error) { wishlistContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); refreshIcons(); return; }
  if (!wishlistItems.length) {
    wishlistContainer.innerHTML = renderEmptyState({
      iconName: 'heart', title: 'Your wishlist is empty', message: 'Tap the heart on any book in the catalog to save it here.',
      actionHtml: '<a class="button button-primary button-small" href="../shared/catalog.html">Explore Catalog</a>',
    });
    refreshIcons();
    return;
  }

  // Output: Display saved item list
  wishlistContainer.innerHTML = `<ul class="item-list">${wishlistItems.map(({ created_at: savedAt, books: book }) => {
    const { availableCopies, totalCopies } = getAvailabilitySummary(book.book_items);
    const canReserve = totalCopies > 0 && availableCopies === 0;
    return `
      <li class="item-list-row" style="align-items:flex-start">
        <div class="book-cover" style="width:56px;border-radius:6px;flex-shrink:0">${renderBookCover(book)}</div>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(book.title)}</p>
          <p class="item-list-meta">${escapeHtml(book.authors || '')}</p>
          <p class="item-list-meta">${escapeHtml(book.shelf_location || '')} · saved ${formatDate(savedAt)}</p>
          <div class="cluster" style="margin-top:0.4rem">
            ${renderAvailabilityBadge(book.book_items)}
            ${canReserve ? `<button class="button button-primary button-small" data-reserve-book="${book.id}">${icon('bookmark-plus')} Reserve</button>` : ''}
            <button class="button button-ghost button-small" data-remove-book="${book.id}" data-book-title="${escapeHtml(book.title)}" aria-label="Remove ${escapeHtml(book.title)} from saved list">${icon('trash-2')} Remove</button>
          </div>
        </div>
      </li>`;
  }).join('')}</ul>`;
  refreshIcons();
}

wishlistContainer.addEventListener('click', async (event) => {
  const removeButton = event.target.closest('[data-remove-book]');
  const reserveButton = event.target.closest('[data-reserve-book]');
  try {
    if (removeButton) {
      // Input: Click "Remove" icon of specific item → Output: Display confirmation prompt
      const isRemovalConfirmed = await confirmAction({
        title: 'Confirm delete from saved list?',
        message: `Remove "${removeButton.dataset.bookTitle}" from your saved list?`,
        confirmLabel: 'Remove', isDanger: true,
      });
      // Step: Decision - Confirm delete from saved list?
      if (!isRemovalConfirmed) {
        // No → Display "Account Deletion Error" (flowchart label) → End
        showToast('Removal cancelled — the item is still in your saved list.', 'warning');
        return;
      }
      // Yes → Update item deleted from saved list → Display item removed message → End
      await removeBookFromWishlist(userProfile.id, removeButton.dataset.removeBook);
      showToast('Item removed from your saved list.');
      loadWishlist();
    }
    if (reserveButton) {
      setButtonLoading(reserveButton, true, 'Reserving…');
      const { error } = await supabaseClient.rpc('reserve_book', { p_book_id: reserveButton.dataset.reserveBook });
      if (error) throw error;
      showToast('Reserved! Track it under Borrowings & Reservations.');
      loadWishlist();
    }
  } catch (actionError) {
    showToast(getErrorMessage(actionError), 'error');
    if (reserveButton) setButtonLoading(reserveButton, false);
  }
});

loadWishlist();

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'wishlist', tableNames: ['wishlist_items', 'books', 'book_items'], onChange: loadWishlist });
```

## `pages/staff/user-management.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>User Management · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
  <script src="https://unpkg.com/html5-qrcode@2.3.8/html5-qrcode.min.js" defer></script>
</head>
<body>
  <!-- The sidebar and top bar are added by components/application-shell.js after the role check -->
  <main id="main-content" class="page-content" hidden>
    <div class="page-header">
      <div>
        <h2>User management</h2>
        <p>Add, view, edit and delete accounts, or scan a library card at the desk.</p>
      </div>
      <!-- Flowchart 1.1 Staff: Select Add New User -->
      <button class="button button-primary" id="add-new-user-button"><i data-lucide="user-plus"></i> Add New User</button>
    </div>

    <div class="tab-list" role="tablist" aria-label="User management sections" id="user-management-tabs">
      <button class="tab-button" role="tab" id="users-tab" aria-controls="users-panel" aria-selected="true" data-tab-key="users">All users</button>
      <button class="tab-button" role="tab" id="view-profile-tab" aria-controls="view-profile-panel" aria-selected="false" tabindex="-1" data-tab-key="view">View User Profile</button>
      <button class="tab-button" role="tab" id="scan-tab" aria-controls="scan-panel" aria-selected="false" tabindex="-1" data-tab-key="scan">Desk scan (QR)</button>
    </div>

    <section id="users-panel" role="tabpanel" aria-labelledby="users-tab" class="card">
      <div class="filter-bar">
        <label for="role-filter-select" class="visually-hidden">Filter by role</label>
        <select class="form-select" id="role-filter-select">
          <option value="">All roles</option><option value="student">Students</option><option value="staff">Staff</option>
        </select>
        <label for="status-filter-select" class="visually-hidden">Filter by status</label>
        <select class="form-select" id="status-filter-select">
          <option value="">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="archived">Archived</option>
        </select>
      </div>
      <div class="table-wrapper" id="users-table-container" aria-live="polite"></div>
    </section>

    <!-- Flowchart 1.2 Staff: View User Profile -->
    <section id="view-profile-panel" role="tabpanel" aria-labelledby="view-profile-tab" hidden>
      <div class="grid-sidebar-layout">
        <div class="card" id="view-profile-result" aria-live="polite">
          <div class="empty-state"><div class="empty-state-icon"><i data-lucide="user-search"></i></div><h3>Search for a user</h3><p>Enter a User ID, name or email.</p></div>
        </div>
        <div class="card">
          <form id="view-profile-search-form" class="form-field" role="search">
            <label class="form-label" for="view-profile-search-input">Enter User ID or Search Details</label>
            <div class="input-with-button">
              <input class="form-input" id="view-profile-search-input" name="search_details" placeholder="S2026001, name or email" autocomplete="off" required>
              <button class="button button-primary" type="submit"><i data-lucide="search"></i> Search</button>
            </div>
          </form>
        </div>
      </div>
    </section>

    <!-- Flowchart 1.5 (staff side): Staff Scans QR Code? -->
    <section id="scan-panel" role="tabpanel" aria-labelledby="scan-tab" hidden>
      <div class="grid grid-two-columns">
        <div class="card">
          <div class="card-header"><h3>Scan library card</h3></div>
          <div id="qr-scanner-area" class="qr-scanner-area" aria-label="Camera preview"></div>
          <div class="cluster" style="margin-top:0.75rem">
            <button type="button" class="button button-primary" id="start-camera-button"><i data-lucide="camera"></i> Start camera</button>
            <button type="button" class="button button-secondary" id="stop-camera-button" hidden><i data-lucide="camera-off"></i> Stop</button>
          </div>
          <hr class="divider">
          <form id="manual-lookup-form" class="form-field">
            <label class="form-label" for="manual-identifier-input">Or type a Student / Staff ID</label>
            <div class="input-with-button">
              <input class="form-input" id="manual-identifier-input" placeholder="S2026001" autocapitalize="characters">
              <button class="button button-secondary" type="submit">Look up</button>
            </div>
          </form>
        </div>
        <div class="card" id="scanned-user-panel" aria-live="polite">
          <div class="empty-state"><div class="empty-state-icon"><i data-lucide="scan-line"></i></div><h3>No card scanned yet</h3><p>The account details for checkout will appear here.</p></div>
        </div>
      </div>
    </section>
  </main>

  <script type="module" src="../../js/pages/staff/user-management-page.js"></script>
</body>
</html>
```

## `pages/shared/profile.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My Profile · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
</head>
<body>
  <!-- The sidebar and top bar are added by components/application-shell.js after the role check -->
  <main id="main-content" class="page-content" hidden>
    <div class="page-header">
      <div>
        <h2>My profile</h2>
        <p>View and update your account details.</p>
      </div>
    </div>

    <!-- Flowchart 1.2 Student: Account active? No → Display Warning banner -->
    <div id="account-warning-banner" class="notice is-danger" role="alert" hidden style="margin-bottom:1.25rem"></div>

    <div class="grid-sidebar-layout" id="profile-content" hidden>
      <div class="stack">
        <!-- Display User Profile Details -->
        <section class="card" aria-labelledby="profile-details-heading" id="profile-details-card">
          <div class="card-header">
            <h2 id="profile-details-heading">User Profile Details</h2>
            <button type="button" class="button button-secondary button-small" id="edit-profile-button"><i data-lucide="pencil"></i> Edit User Profile</button>
          </div>
          <dl class="detail-list" id="profile-details-list"></dl>
        </section>

        <!-- Flowchart 1.3: Display profile → Enter new user details -->
        <section class="card" aria-labelledby="edit-profile-heading" id="edit-profile-card" hidden>
          <div class="card-header"><h2 id="edit-profile-heading">Edit User Profile</h2></div>
          <div id="edit-profile-message" aria-live="assertive"></div>
          <form id="profile-form" class="form-grid has-two-columns" novalidate>
            <div class="form-field spans-full">
              <label class="form-label" for="full-name-input">Full name</label>
              <input class="form-input" id="full-name-input" name="full_name" required autocomplete="name">
              <span class="form-error" data-error-for="full_name" hidden></span>
            </div>
            <div class="form-field">
              <label class="form-label" for="library-identifier-input">ID</label>
              <input class="form-input" id="library-identifier-input" readonly aria-describedby="identifier-help">
              <span class="form-help" id="identifier-help">Only library staff can change this.</span>
            </div>
            <div class="form-field">
              <label class="form-label" for="phone-number-input">Phone number</label>
              <input class="form-input" id="phone-number-input" name="phone_number" type="tel" autocomplete="tel">
              <span class="form-error" data-error-for="phone_number" hidden></span>
            </div>
            <div class="form-field" data-student-only>
              <label class="form-label" for="faculty-input">Faculty</label>
              <input class="form-input" id="faculty-input" name="faculty">
              <span class="form-error" data-error-for="faculty" hidden></span>
            </div>
            <div class="form-field" data-student-only>
              <label class="form-label" for="programme-input">Programme</label>
              <input class="form-input" id="programme-input" name="programme">
              <span class="form-error" data-error-for="programme" hidden></span>
            </div>
            <div class="form-field" data-student-only>
              <label class="form-label" for="year-of-study-select">Year of study</label>
              <select class="form-select" id="year-of-study-select" name="year_of_study">
                <option value="">Not set</option>
                <option value="1">Year 1</option><option value="2">Year 2</option><option value="3">Year 3</option>
                <option value="4">Year 4</option><option value="5">Year 5+</option>
              </select>
              <span class="form-error" data-error-for="year_of_study" hidden></span>
            </div>
            <div class="form-actions spans-full form-field">
              <button type="button" class="button button-secondary" id="cancel-edit-button">Cancel</button>
              <button type="submit" class="button button-primary" id="save-profile-button"><i data-lucide="save"></i> Update</button>
            </div>
          </form>
        </section>

        <section class="card" aria-labelledby="change-password-heading">
          <div class="card-header"><h2 id="change-password-heading">Change password</h2></div>
          <form id="change-password-form" class="form-grid has-two-columns" novalidate>
            <div class="form-field spans-full">
              <label class="form-label" for="current-password-input">Current password</label>
              <input class="form-input" id="current-password-input" type="password" autocomplete="current-password" required>
            </div>
            <div class="form-field">
              <label class="form-label" for="new-password-input">New password</label>
              <input class="form-input" id="new-password-input" type="password" autocomplete="new-password" required aria-describedby="new-password-rules">
              <ul class="password-rules" id="new-password-rules"></ul>
            </div>
            <div class="form-field">
              <label class="form-label" for="confirm-new-password-input">Confirm new password</label>
              <input class="form-input" id="confirm-new-password-input" type="password" autocomplete="new-password" required>
            </div>
            <div class="form-actions spans-full form-field">
              <button type="submit" class="button button-secondary" id="change-password-button"><i data-lucide="key-round"></i> Update password</button>
            </div>
          </form>
        </section>
      </div>

      <aside class="stack">
        <section class="card" style="text-align:center" aria-label="Account summary">
          <span class="user-avatar is-large" id="profile-avatar" style="margin:0 auto 0.75rem" aria-hidden="true"></span>
          <h3 id="profile-name-heading" style="margin-bottom:0.1rem"></h3>
          <p class="text-muted" id="profile-role-text" style="margin-bottom:0.75rem"></p>
          <a class="button button-accent button-full-width" href="library-card.html"><i data-lucide="qr-code"></i> Open library card</a>
        </section>

        <!-- Flowchart 1.4 Student: Select delete account -->
        <section class="card" data-student-only aria-labelledby="delete-account-heading">
          <h3 id="delete-account-heading">Delete account</h3>
          <p class="text-muted" style="font-size:0.9rem">Permanently delete your library account and its history. You must return all books and pay all fines first.</p>
          <div id="delete-account-message" aria-live="assertive"></div>
          <button type="button" class="button button-danger button-small" id="delete-account-button"><i data-lucide="trash-2"></i> Delete my account</button>
        </section>
      </aside>
    </div>
  </main>

  <script type="module" src="../../js/pages/shared/profile-page.js"></script>
</body>
</html>
```

## `pages/shared/library-card.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Digital Library Card · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
  <script src="https://cdn.jsdelivr.net/npm/qrcodejs@1.0.0/qrcode.min.js" defer></script>
</head>
<body>
  <!-- The sidebar and top bar are added by components/application-shell.js after the role check -->
  <main id="main-content" class="page-content" hidden>
    <div class="page-header no-print">
      <div>
        <h2>Digital library card</h2>
        <p id="library-card-intro">Show this QR code at the counter. Staff scan it to open your account for checkout.</p>
      </div>
    </div>

    <div id="library-card-status" aria-live="polite"></div>

    <article class="library-card" aria-labelledby="library-card-name" id="library-card" hidden>
      <div class="library-card-top">
        <div class="cluster" style="gap:0.75rem">
          <img src="../../assets/images/library-logo.png" alt="" width="42" height="42">
          <div><small>University Library</small><strong>Library Tracker System</strong></div>
        </div>
        <span class="status-badge is-success" id="card-role-badge">Student</span>
      </div>
      <div class="library-card-body">
        <div class="library-card-qr" id="library-card-qr" role="img" aria-label="QR code for your library card"></div>
        <p class="library-card-name" id="library-card-name"></p>
        <p class="library-card-identifier" id="library-card-identifier"></p>
        <p class="text-muted" id="library-card-programme" style="font-size:0.88rem;margin:0"></p>
        <p class="form-help" id="library-card-code-text" style="margin-top:0.5rem"></p>
      </div>
    </article>

    <div class="cluster no-print" style="justify-content:center;margin-top:1.5rem">
      <button type="button" class="button button-secondary" id="print-card-button"><i data-lucide="printer"></i> Print card</button>
    </div>

    <!-- Flowchart 1.5 Staff: Clock-in? -->
    <section class="card no-print" id="staff-clock-panel" hidden style="max-width:420px;margin:1.5rem auto 0" aria-labelledby="clock-heading">
      <div class="card-header"><h3 id="clock-heading">Staff clock-in</h3><span class="status-badge" id="clock-status-badge">Loading…</span></div>
      <p id="clock-result-text" class="text-muted" aria-live="polite"></p>
      <button type="button" class="button button-primary button-full-width" id="clock-button"><i data-lucide="clock"></i> <span>Clock in</span></button>
      <h4 style="margin-top:1.25rem">Recent shifts</h4>
      <ul class="item-list" id="recent-shifts-list"></ul>
    </section>
  </main>

  <script type="module" src="../../js/pages/shared/library-card-page.js"></script>
</body>
</html>
```

## `pages/staff/inventory.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Catalogue Dashboard · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
</head>
<body>
  <!-- The sidebar and top bar are added by components/application-shell.js after the role check -->
  <main id="main-content" class="page-content" hidden>
    <div class="page-header">
      <div>
        <h2>Catalogue dashboard</h2>
        <p>Search the inventory, add new items (auto-filled by ISBN from Google Books), edit metadata and archive records.</p>
      </div>
      <!-- Flowchart 2.1 Staff: Select "Add New Item" -->
      <button class="button button-primary" id="add-new-item-button"><i data-lucide="book-plus"></i> Add New Item</button>
    </div>

    <section class="card" aria-labelledby="inventory-search-heading">
      <h3 id="inventory-search-heading" class="visually-hidden">Search inventory</h3>
      <!-- Flowchart 2.2 Staff: Select filter and enter keywords -->
      <form class="filter-bar" id="inventory-search-form" role="search">
        <div class="search-bar">
          <i data-lucide="search"></i>
          <label for="inventory-search-input" class="visually-hidden">Keywords</label>
          <input class="form-input" id="inventory-search-input" name="keywords" type="search" placeholder="Title, author or ISBN">
        </div>
        <label for="inventory-category-select" class="visually-hidden">Category filter</label>
        <select class="form-select" id="inventory-category-select" name="category"><option value="">All categories</option></select>
        <label for="inventory-status-select" class="visually-hidden">Status filter</label>
        <select class="form-select" id="inventory-status-select" name="book_status">
          <option value="active">Active titles</option><option value="archived">Archived titles</option><option value="">All titles</option>
        </select>
        <button class="button button-secondary" type="submit"><i data-lucide="search"></i> Search</button>
      </form>
    </section>

    <!-- Flowchart 2.2 Staff: Display Global Inventory Report / Display "No inventory records match" -->
    <section aria-labelledby="global-inventory-report-heading" style="margin-top:1.25rem">
      <h2 id="global-inventory-report-heading" class="visually-hidden">Global Inventory Report</h2>
      <div id="inventory-report-summary" class="grid grid-four-columns" style="margin-bottom:1rem"></div>
      <div class="card"><div class="table-wrapper" id="inventory-table-container" aria-live="polite"></div></div>
    </section>
  </main>

  <script type="module" src="../../js/pages/staff/inventory-page.js"></script>
</body>
</html>
```

## `pages/shared/catalog.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Catalog · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
</head>
<body>
  <!-- The sidebar and top bar are added by components/application-shell.js after the role check -->
  <main id="main-content" class="page-content" hidden>
    <div class="page-header">
      <div>
        <h2>Catalogue dashboard</h2>
        <p>Search by title, author or ISBN and see live availability and shelf locations.</p>
      </div>
      <!-- Flowchart 2.1 Student: Select "Request a Book" -->
      <a class="button button-accent" id="request-book-button" href="../student/requests-and-reports.html?new=1" hidden><i data-lucide="book-plus"></i> Request a Book</a>
    </div>

    <form class="filter-bar card" id="catalog-filter-form" role="search" style="padding:0.85rem">
      <div class="search-bar">
        <i data-lucide="search"></i>
        <label for="catalog-search-input" class="visually-hidden">Search the catalog</label>
        <input class="form-input" id="catalog-search-input" type="search" placeholder="Title, author or ISBN">
      </div>
      <label for="category-filter-select" class="visually-hidden">Category</label>
      <select class="form-select" id="category-filter-select"><option value="">All categories</option></select>
      <label for="availability-filter-select" class="visually-hidden">Availability</label>
      <select class="form-select" id="availability-filter-select">
        <option value="">Any availability</option>
        <option value="available">Available now</option>
        <option value="on_loan">All copies on loan</option>
      </select>
      <label for="sort-order-select" class="visually-hidden">Sort by</label>
      <select class="form-select" id="sort-order-select">
        <option value="title">Title A–Z</option>
        <option value="newest">Newest added</option>
        <option value="published">Publication year</option>
      </select>
    </form>

    <p class="text-muted" id="catalog-result-count" aria-live="polite" style="font-size:0.88rem"></p>
    <div class="book-grid" id="catalog-book-grid"></div>
  </main>

  <script type="module" src="../../js/pages/shared/catalog-page.js"></script>
</body>
</html>
```

## `pages/student/requests-and-reports.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Requests & Reports · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
</head>
<body>
  <!-- The sidebar and top bar are added by components/application-shell.js after the role check -->
  <main id="main-content" class="page-content" hidden>
    <div class="page-header">
      <div>
        <h2>Book requests &amp; error reports</h2>
        <p>Ask the library to buy a book, or follow up on problems you reported.</p>
      </div>
    </div>

    <div class="tab-list" role="tablist" aria-label="Requests and reports" id="requests-tabs">
      <button class="tab-button" role="tab" id="requests-tab" aria-controls="requests-panel" aria-selected="true" data-tab-key="requests">Purchase requests</button>
      <button class="tab-button" role="tab" id="reports-tab" aria-controls="reports-panel" aria-selected="false" tabindex="-1" data-tab-key="reports">Error reports</button>
    </div>

    <section id="requests-panel" role="tabpanel" aria-labelledby="requests-tab">
      <div class="grid-sidebar-layout">
        <div class="card">
          <div class="card-header"><h3>My requests</h3></div>
          <div id="my-requests-list" aria-live="polite"></div>
        </div>
        <div class="card">
          <div class="card-header"><h3>Book Acquisition Request</h3></div>
          <!-- Flowchart 2.1 Student: Select "New Acquisition Request" → Displays Book Acquisition Request Form -->
          <button type="button" class="button button-primary button-full-width" id="new-acquisition-request-button"><i data-lucide="book-plus"></i> New Acquisition Request</button>
          <div id="acquisition-request-result" aria-live="polite" style="margin-top:1rem"></div>
          <form id="acquisition-request-form" class="form-grid" novalidate hidden>
            <div class="form-field">
              <label class="form-label" for="request-isbn-input">ISBN (optional)</label>
              <div class="input-with-button">
                <input class="form-input" id="request-isbn-input" name="isbn" inputmode="numeric" placeholder="978…">
                <button type="button" class="button button-secondary" id="request-isbn-lookup-button"><i data-lucide="sparkles"></i> Fill</button>
              </div>
              <span class="form-help">Fill in the details automatically from Google Books.</span>
            </div>
            <div class="form-field">
              <label class="form-label" for="request-title-input">Title <span class="required-marker" aria-hidden="true">*</span></label>
              <input class="form-input" id="request-title-input" name="title" required>
              <span class="form-error" data-error-for="title" hidden></span>
            </div>
            <div class="form-field">
              <label class="form-label" for="request-authors-input">Author(s)</label>
              <input class="form-input" id="request-authors-input" name="authors">
            </div>
            <div class="form-field">
              <label class="form-label" for="request-reason-input">Why should the library get it?</label>
              <textarea class="form-textarea" id="request-reason-input" name="request_reason" placeholder="e.g. Recommended reading for CS201"></textarea>
            </div>
            <span class="form-error" data-error-for="isbn" hidden></span>
            <button type="submit" class="button button-primary" id="submit-request-button">Submit request</button>
          </form>
        </div>
      </div>
    </section>

    <section id="reports-panel" role="tabpanel" aria-labelledby="reports-tab" hidden>
      <div class="card">
        <div class="card-header">
          <h3>My error reports</h3>
          <a class="button button-secondary button-small" href="../shared/catalog.html"><i data-lucide="flag"></i> Report from catalog</a>
        </div>
        <div id="my-reports-list" aria-live="polite"></div>
      </div>
    </section>
  </main>

  <script type="module" src="../../js/pages/student/requests-and-reports-page.js"></script>
</body>
</html>
```

## `pages/student/wishlist.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>My Wishlist · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
</head>
<body>
  <!-- The sidebar and top bar are added by components/application-shell.js after the role check -->
  <main id="main-content" class="page-content" hidden>
    <div class="page-header">
      <div>
        <h2>My saved list</h2>
        <p>Books you saved for later, with live availability.</p>
      </div>
      <a class="button button-secondary" href="../shared/catalog.html"><i data-lucide="search"></i> Browse catalog</a>
    </div>
    <section class="card">
      <div class="table-wrapper" id="wishlist-container" aria-live="polite"></div>
    </section>
  </main>

  <script type="module" src="../../js/pages/student/wishlist-page.js"></script>
</body>
</html>
```

## `pages/authentication/register.html`

```html
<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Register · Library Tracker System</title>
  <link rel="icon" href="../../assets/images/library-logo.png">
  <link rel="preconnect" href="https://fonts.googleapis.com">
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
  <link href="https://fonts.googleapis.com/css2?family=Plus+Jakarta+Sans:wght@400;500;600;700;800&display=swap" rel="stylesheet">
  <link rel="stylesheet" href="../../css/base.css">
  <link rel="stylesheet" href="../../css/layout.css">
  <link rel="stylesheet" href="../../css/components.css">
  <link rel="stylesheet" href="../../css/pages.css">
  <script src="https://unpkg.com/lucide@latest/dist/umd/lucide.min.js" defer></script>
</head>
<body>
  <a class="skip-link" href="#main-content">Skip to main content</a>
  <div class="authentication-page">
    <aside class="authentication-visual" aria-hidden="true">
      <a class="brand-link" href="../../index.html" tabindex="-1">
        <img src="../../assets/images/library-logo.png" alt="" width="40" height="40">
        <span>Library Tracker<small>University Library Portal</small></span>
      </a>
      <img src="../../assets/images/library-hero-illustration.png" alt="">
      <blockquote>“Find it, borrow it, book it — the whole library in your pocket.”<small class="text-muted">Library Tracker System</small></blockquote>
    </aside>
    <main class="authentication-panel" id="main-content" tabindex="-1">
      <div class="authentication-card">
        <a class="brand-link" href="../../index.html">
          <img src="../../assets/images/library-logo.png" alt="" width="40" height="40">
          <span>Library Tracker<small>University Library Portal</small></span>
        </a>
    <h1>Create your account</h1>
    <p class="authentication-subtitle">Student registration. All fields are required. We'll email you a link to verify your university email.</p>

    <div id="register-notice" class="notice" role="alert" hidden style="margin-bottom:1rem"></div>

    <form class="authentication-form" id="register-form" novalidate>
      <!-- 1. Full name -->
      <div class="form-field">
        <label class="form-label" for="full-name-input">Full name <span class="required-marker" aria-hidden="true">*</span></label>
        <input class="form-input" id="full-name-input" name="full_name" type="text" autocomplete="name" required>
        <span class="form-error" data-error-for="full_name" hidden></span>
      </div>

      <div class="form-grid has-two-columns">
        <!-- 2. Student ID -->
        <div class="form-field">
          <label class="form-label" for="library-identifier-input">Student ID <span class="required-marker" aria-hidden="true">*</span></label>
          <input class="form-input" id="library-identifier-input" name="library_identifier" type="text" placeholder="S2026001" autocapitalize="characters" required aria-describedby="library-identifier-help">
          <span class="form-help" id="library-identifier-help">A letter followed by 6–10 digits</span>
          <span class="form-error" data-error-for="library_identifier" hidden></span>
        </div>
        <!-- 3. Phone number -->
        <div class="form-field">
          <label class="form-label" for="phone-number-input">Phone number <span class="required-marker" aria-hidden="true">*</span></label>
          <input class="form-input" id="phone-number-input" name="phone_number" type="tel" autocomplete="tel" placeholder="012-345 6789" required>
          <span class="form-error" data-error-for="phone_number" hidden></span>
        </div>
      </div>

      <!-- 4. University email -->
      <div class="form-field">
        <label class="form-label" for="email-input">University email <span class="required-marker" aria-hidden="true">*</span></label>
        <input class="form-input" id="email-input" name="email" type="email" autocomplete="email" required>
        <span class="form-error" data-error-for="email" hidden></span>
      </div>

      <div class="form-grid has-two-columns">
        <!-- 5. Faculty -->
        <div class="form-field">
          <label class="form-label" for="faculty-select">Faculty <span class="required-marker" aria-hidden="true">*</span></label>
          <select class="form-select" id="faculty-select" name="faculty" required>
            <option value="">Select faculty</option>
            <option>Faculty of Computing</option>
            <option>Faculty of Engineering</option>
            <option>Faculty of Business</option>
            <option>Faculty of Science</option>
            <option>Faculty of Arts &amp; Social Sciences</option>
            <option>Faculty of Medicine</option>
          </select>
          <span class="form-error" data-error-for="faculty" hidden></span>
        </div>
        <!-- 6. Year of study -->
        <div class="form-field">
          <label class="form-label" for="year-of-study-select">Year of study <span class="required-marker" aria-hidden="true">*</span></label>
          <select class="form-select" id="year-of-study-select" name="year_of_study" required>
            <option value="">Select year</option>
            <option value="1">Year 1</option><option value="2">Year 2</option><option value="3">Year 3</option>
            <option value="4">Year 4</option><option value="5">Year 5+</option>
          </select>
          <span class="form-error" data-error-for="year_of_study" hidden></span>
        </div>
      </div>

      <!-- 7. Programme -->
      <div class="form-field">
        <label class="form-label" for="programme-input">Programme <span class="required-marker" aria-hidden="true">*</span></label>
        <input class="form-input" id="programme-input" name="programme" type="text" placeholder="e.g. Bachelor of Computer Science" required>
        <span class="form-error" data-error-for="programme" hidden></span>
      </div>

      <!-- 8. Password + confirm -->
      <div class="form-field">
        <label class="form-label" for="password-input">Password <span class="required-marker" aria-hidden="true">*</span></label>
        <div class="password-field">
          <input class="form-input" id="password-input" name="password" type="password" autocomplete="new-password" required aria-describedby="password-rules-list">
          <button type="button" class="password-toggle" id="password-toggle-button" aria-label="Show password" aria-pressed="false"><i data-lucide="eye"></i></button>
        </div>
        <ul class="password-rules" id="password-rules-list" aria-label="Password requirements"></ul>
        <span class="form-error" data-error-for="password" hidden></span>
      </div>

      <div class="form-field">
        <label class="form-label" for="confirm-password-input">Confirm password <span class="required-marker" aria-hidden="true">*</span></label>
        <input class="form-input" id="confirm-password-input" name="confirm_password" type="password" autocomplete="new-password" required>
        <span class="form-error" data-error-for="confirm_password" hidden></span>
      </div>

      <!-- 9. Library policy agreement (required) -->
      <label class="cluster" style="font-size:0.9rem;align-items:flex-start;flex-wrap:nowrap">
        <input type="checkbox" name="accepted_library_policy" id="accept-policy-checkbox" required style="margin-top:0.3rem">
        <span>I agree to follow the library policy</span>
      </label>
      <span class="form-error" data-error-for="accepted_library_policy" hidden></span>

      <button type="submit" class="button button-primary button-large button-full-width" id="register-submit-button">Create account</button>
    </form>

    <div class="authentication-links">
      <a href="login.html">Already registered? Sign in</a>
    </div>
      </div>
    </main>
  </div>

  <script type="module" src="../../js/pages/authentication/register-page.js"></script>
</body>
</html>
```

## `database/04-library-business-functions.sql` — Module 1 & 2 functions

```sql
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
    from public.reservations where book_id = p_book_id and reservation_status in ('waiting', 'ready_for_pickup');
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
```

## `database/01-tables.sql` — Module 1 tables (`profiles`, `staff_attendance`)

```sql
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
  user_role           text not null default 'student' check (user_role in ('student', 'staff')),
  account_status      text not null default 'active' check (account_status in ('active', 'suspended', 'archived')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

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
```

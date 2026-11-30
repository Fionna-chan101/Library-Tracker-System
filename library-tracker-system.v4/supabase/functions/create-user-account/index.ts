// =====================================================================
// Edge Function: create-user-account   (Module 1 — flowchart 1.1 Staff "Add New User")
// Runs on Supabase with the service-role key, which a browser must never have.
// The browser handles: Opens User Management → Select Add New User → Enter details → Confirm New Account?
// This function handles the server-side steps below and re-checks every decision.
// =====================================================================
// Plain JavaScript (no TypeScript types). The file keeps the name index.ts because that is the
// entry file Supabase Edge Functions look for; Deno runs plain JavaScript in it unchanged.
import { createClient } from 'jsr:@supabase/supabase-js@2';

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const ALLOWED_ROLES = ['student', 'staff'];

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), { status, headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' } });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: CORS_HEADERS });
  if (request.method !== 'POST') return jsonResponse(405, { step: 'error', message: 'Use POST.' });

  const supabaseAdminClient = createClient(Deno.env.get('SUPABASE_URL'), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'), {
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
  const validationErrors = {};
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

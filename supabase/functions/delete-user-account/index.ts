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

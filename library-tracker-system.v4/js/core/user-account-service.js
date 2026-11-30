/**
 * Module 1 — account actions:
 *   create-user-account Edge Function (flowchart 1.1 Staff "Add New User"; needs the service-role key)
 *   deactivate_account / reactivate_account database functions (flowchart 1.4 "Delete account" = soft delete)
 * Each result carries a `step` naming the flowchart output to display, e.g.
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

/**
 * Flowchart 1.4: Account deleted — a SOFT delete. The account is deactivated and every record is kept,
 * so it can be reactivated later. The database re-checks permission and unreturned books / unpaid fines.
 */
export async function deleteUserAccount(userId) {
  const { data, error } = await supabaseClient.rpc('deactivate_account', { p_user_id: userId });
  if (!error) return { isSuccessful: true, step: 'display_account_deleted', message: 'Account Deleted', ...data };
  if (/Cannot delete/i.test(error.message)) return { isSuccessful: false, step: 'display_cannot_delete', message: error.message };
  if (/Permission Denied/i.test(error.message)) return { isSuccessful: false, step: 'display_permission_denied', message: 'Permission Denied' };
  return { isSuccessful: false, step: 'error', message: error.message };
}

/** Staff: turn a deleted (deactivated) student account back on. All its old records are still there. */
export async function reactivateUserAccount(userId) {
  const { error } = await supabaseClient.rpc('reactivate_account', { p_user_id: userId });
  if (error) throw error;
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

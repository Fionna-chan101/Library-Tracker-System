/**
 * Shared helpers used by several modules (3, 4 and later 5, 6).
 * Keep only small, general lookups here; each module's own logic lives in js/modules/.
 */
import { supabaseClient } from '../../config/supabase-config.js';

/** Labels for book copy statuses, using the library's wording. */
export const BOOK_STATUS_LABELS = {
  available: 'Available',
  borrowed: 'Checked Out',
  on_hold: 'Reserved',
  damaged: 'Damaged',
  lost: 'Lost',
  archived: 'Archived',
};

/** Find an active student by Student ID (e.g. S2026001). Returns the profile, or null if not found. */
export async function findStudentByIdentifier(libraryIdentifier) {
  const cleanedIdentifier = String(libraryIdentifier || '').trim().toUpperCase();
  if (!cleanedIdentifier) return null;

  const { data: student, error } = await supabaseClient
    .from('profiles')
    .select('id, library_identifier, full_name, email, account_status, user_role, outstanding_fine_balance')
    .eq('library_identifier', cleanedIdentifier)
    .eq('user_role', 'student')
    .maybeSingle();
  if (error) throw error;
  return student;
}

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

/** Search students by ID, name or email (for "Select Student" lists). */
export async function searchStudents(searchText) {
  const cleanedText = String(searchText || '').replace(/[,()*%\\]/g, ' ').trim();
  let studentsQuery = supabaseClient
    .from('profiles')
    .select('id, library_identifier, full_name, email, account_status, outstanding_fine_balance')
    .eq('user_role', 'student')
    .order('full_name')
    .limit(20);
  if (cleanedText) {
    studentsQuery = studentsQuery.or(`library_identifier.ilike.%${cleanedText}%,full_name.ilike.%${cleanedText}%,email.ilike.%${cleanedText}%`);
  }
  const { data: students, error } = await studentsQuery;
  if (error) throw error;
  return students;
}

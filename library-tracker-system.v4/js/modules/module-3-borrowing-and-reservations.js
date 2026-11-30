/**
 * =====================================================================
 * MODULE 3 — Borrowing & Reservations
 * Data and validation for flowcharts 3.1 – 3.4 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   3.1 Staff   Create Borrowing Record        → checkBookAvailable, createBorrowingRecord
 *   3.1 Student Reserve a Book                 → checkBookAvailableForReservation, createReservationRecord
 *   3.2 Staff   View Borrowing & Reservations  → retrieveBorrowingAndReservationRecords
 *   3.2 Student View Borrowing History         → retrieveOwnBorrowingRecords
 *   3.3 Staff   Update Borrowing Status        → saveBorrowingRecord
 *   3.3 Student Edit Reservation Details       → validateReservationChanges, updateReservationRecord
 *   3.4 Staff   Delete Reservation Record      → deleteReservationRecord
 *   3.4 Student Cancel Reservation             → isReservationPending, cancelReservation
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { confirmAction, formatDateTime, getDayDifference, getErrorMessage, getLibraryTodayDateString, showToast } from '../core/user-interface-helpers.js';

/* ---------------------------------------------------------------------
   3.1 Staff — Create Borrowing Record
   --------------------------------------------------------------------- */

/** "Select Book": find copies by barcode, title or ISBN, with their status. */
export async function searchBookCopies(searchText) {
  const cleanedText = String(searchText || '').replace(/[,()*%\\]/g, ' ').trim();
  if (!cleanedText) return [];

  // An exact barcode match comes first
  const { data: barcodeMatches, error: barcodeError } = await supabaseClient
    .from('book_items')
    .select('id, item_barcode, item_status, books!inner(id, title, authors, isbn, shelf_location)')
    .eq('item_barcode', cleanedText.toUpperCase());
  if (barcodeError) throw barcodeError;
  if (barcodeMatches.length > 0) return barcodeMatches;

  // Otherwise search by title or ISBN
  const { data: titleMatches, error: titleError } = await supabaseClient
    .from('book_items')
    .select('id, item_barcode, item_status, books!inner(id, title, authors, isbn, shelf_location)')
    .or(`title.ilike.%${cleanedText}%,isbn.ilike.%${cleanedText.replace(/-/g, '')}%`, { referencedTable: 'books' })
    .neq('item_status', 'archived')
    .order('item_barcode')
    .limit(30);
  if (titleError) throw titleError;
  return titleMatches;
}

/**
 * Decision "Book Available?" (3.1 Staff).
 * A copy is available if it is on the shelf, or if it is on hold for THIS student's own reservation.
 */
export async function checkBookAvailable(bookCopy, student) {
  if (bookCopy.item_status === 'available') {
    return { isAvailable: true, reason: '' };
  }

  if (bookCopy.item_status === 'on_hold') {
    const { data: studentReservation, error } = await supabaseClient
      .from('reservations')
      .select('id')
      .eq('held_book_item_id', bookCopy.id)
      .eq('user_id', student.id)
      .eq('reservation_status', 'pending')
      .maybeSingle();
    if (error) throw error;
    if (studentReservation) {
      return { isAvailable: true, reason: 'This copy was reserved by this student.' };
    }
    return { isAvailable: false, reason: 'This copy is reserved for another student.' };
  }

  return { isAvailable: false, reason: `This copy is ${bookCopy.item_status.replace('_', ' ')}.` };
}

/** Default due date for "Set Borrowing Date and Due Date" (today + loan period). */
export function getDefaultDueDate(libraryPolicies) {
  return getLibraryTodayDateString(libraryPolicies.loan_period_days);
}

/** Returns an error message for the chosen due date, or '' when it is fine. */
export function validateDueDate(dueDateString) {
  if (!dueDateString) return 'Choose a due date.';
  if (getDayDifference(getLibraryTodayDateString(), dueDateString) <= 0) return 'The due date must be after today.';
  return '';
}

/** "Create Borrowing Record" + "Update Book Availability" (both done together by the database). */
export async function createBorrowingRecord(itemBarcode, studentIdentifier, dueDateString) {
  const { data, error } = await supabaseClient.rpc('checkout_book_item', {
    p_item_barcode: itemBarcode,
    p_student_identifier: studentIdentifier,
    p_due_date: dueDateString,
  });
  if (error) throw error;
  return data; // { borrowing_id, borrowed_at, due_date, student_name, item_barcode }
}

/* ---------------------------------------------------------------------
   3.2 — View records
   --------------------------------------------------------------------- */

/** 3.2 Student: "Retrieve Own Borrowing Records" (newest first). */
export async function retrieveOwnBorrowingRecords(userId) {
  const { data: borrowingRecords, error } = await supabaseClient
    .from('borrowings')
    .select('id, borrowed_at, due_date, returned_at, renewal_count, borrowing_status, book_items(item_barcode, books(title, authors))')
    .eq('user_id', userId)
    .order('borrowed_at', { ascending: false });
  if (error) throw error;
  return borrowingRecords;
}

/**
 * 3.2 Staff: "Retrieve Borrowing and Reservation Records".
 * Both kinds are returned in one list with the same fields, ready for
 * "Display Student, Book, Due Date and Status".
 */
export async function retrieveBorrowingAndReservationRecords() {
  const { data: borrowingRecords, error: borrowingError } = await supabaseClient
    .from('borrowings')
    .select('id, user_id, borrowed_at, due_date, returned_at, borrowing_status, profiles!borrowings_user_id_fkey(full_name, library_identifier), book_items(item_barcode, books(title))')
    .order('borrowed_at', { ascending: false })
    .limit(300);
  if (borrowingError) throw borrowingError;

  const { data: reservationRecords, error: reservationError } = await supabaseClient
    .from('reservations')
    .select('id, reservation_status, reserved_at, hold_expires_at, preferred_pickup_date, profiles(full_name, library_identifier), books(title), book_items(item_barcode)')
    .order('reserved_at', { ascending: false })
    .limit(300);
  if (reservationError) throw reservationError;

  const allRecords = [];
  for (const borrowing of borrowingRecords) {
    allRecords.push({
      recordType: 'borrowing',
      id: borrowing.id,
      studentName: borrowing.profiles.full_name,
      studentIdentifier: borrowing.profiles.library_identifier,
      bookTitle: borrowing.book_items.books.title,
      itemBarcode: borrowing.book_items.item_barcode,
      dueDate: borrowing.due_date,
      status: borrowing.borrowing_status,
      startedAt: borrowing.borrowed_at,
      originalRecord: borrowing,
    });
  }
  for (const reservation of reservationRecords) {
    allRecords.push({
      recordType: 'reservation',
      id: reservation.id,
      studentName: reservation.profiles.full_name,
      studentIdentifier: reservation.profiles.library_identifier,
      bookTitle: reservation.books.title,
      itemBarcode: reservation.book_items?.item_barcode || '',
      dueDate: reservation.hold_expires_at, // a reservation is "due" when its pickup hold ends
      status: reservation.reservation_status,
      startedAt: reservation.reserved_at,
      originalRecord: reservation,
    });
  }

  // Newest first
  allRecords.sort((firstRecord, secondRecord) => new Date(secondRecord.startedAt) - new Date(firstRecord.startedAt));
  return allRecords;
}

/* ---------------------------------------------------------------------
   3.3 Staff — Update Borrowing Status
   --------------------------------------------------------------------- */

export const BORROWING_STATUS_OPTIONS = ['borrowed', 'returned', 'lost'];

/**
 * "Save Borrowing Record". The database answers "Book Returned?" and, when Yes,
 * also does "Update Book Availability" (plus the automatic overdue fine).
 */
export async function saveBorrowingRecord(borrowingId, newBorrowingStatus, newDueDate) {
  const { data, error } = await supabaseClient.rpc('update_borrowing_status', {
    p_borrowing_id: borrowingId,
    p_new_borrowing_status: newBorrowingStatus,
    p_new_due_date: newBorrowingStatus === 'borrowed' ? newDueDate : null,
  });
  if (error) throw error;
  return data; // { borrowing_status, is_book_returned, days_late, overdue_fine_amount }
}

/** Self-renewal for students (from the DFD; one renewal while not overdue). */
export async function renewBorrowing(borrowingId) {
  const { data: newDueDate, error } = await supabaseClient.rpc('renew_borrowing', { p_borrowing_id: borrowingId });
  if (error) throw error;
  return newDueDate;
}

/* ---------------------------------------------------------------------
   3.1 Student — Reserve a Book
   --------------------------------------------------------------------- */

/** Decision "Book Available?" (3.1 Student): is at least one copy on the shelf right now? */
export async function checkBookAvailableForReservation(bookId) {
  const { count, error } = await supabaseClient
    .from('book_items')
    .select('id', { count: 'exact', head: true })
    .eq('book_id', bookId)
    .eq('item_status', 'available');
  if (error) throw error;
  return count > 0;
}

/** "Create Reservation Record" + "Update Book Availability" (one copy is put on hold). */
export async function createReservationRecord(bookId) {
  const { data, error } = await supabaseClient.rpc('reserve_book', { p_book_id: bookId });
  if (error) throw error;
  return data; // { reservation_id, reservation_status, held_item_barcode, hold_expires_at }
}

/**
 * Flowchart 3.1 Student — the steps after "Search and Select Book".
 * Used by the catalogue and the Saved List, which both let a student select a book.
 *   Book Available?  No  → Display Unavailable → (back to Search and Select Book)
 *                    Yes → Confirm Reservation → Create Reservation Record
 *                          → Update Book Availability → Display Reservation Status → End
 * Returns the new reservation, or null when nothing was reserved.
 */
export async function reserveBookFlow(book, reservationHoldDays) {
  // Decision: Book Available?
  const isBookAvailable = await checkBookAvailableForReservation(book.id);
  if (!isBookAvailable) {
    // No → Display Unavailable → the student goes back to searching
    showToast(`"${book.title}" is unavailable — no copy is on the shelf right now. Please search for another book.`, 'warning', 6000);
    return null;
  }

  // Yes → Confirm Reservation
  const isReservationConfirmed = await confirmAction({
    title: 'Confirm reservation',
    message: `Reserve "${book.title}"? One copy will be kept for you for ${reservationHoldDays} day(s).`,
    confirmLabel: 'Reserve',
  });
  if (!isReservationConfirmed) return null;

  try {
    // Create Reservation Record → Update Book Availability (one database call)
    const newReservation = await createReservationRecord(book.id);
    // Output: Display Reservation Status → End
    showToast(`Reservation ${newReservation.reservation_status}: copy ${newReservation.held_item_barcode} is kept for you until ${formatDateTime(newReservation.hold_expires_at)}.`, 'success', 7000);
    return newReservation;
  } catch (reservationError) {
    // e.g. the last copy was taken a moment ago → still "unavailable"
    showToast(getErrorMessage(reservationError), 'error', 6000);
    return null;
  }
}

/* ---------------------------------------------------------------------
   3.3 / 3.4 Student — My Reservations
   --------------------------------------------------------------------- */

/** "Open My Reservations": the student's reservations, newest first. */
export async function retrieveOwnReservations(userId) {
  const { data: reservations, error } = await supabaseClient
    .from('reservations')
    .select('id, reservation_status, reserved_at, hold_expires_at, preferred_pickup_date, reservation_note, books(title, shelf_location), book_items(item_barcode)')
    .eq('user_id', userId)
    .order('reserved_at', { ascending: false });
  if (error) throw error;
  return reservations;
}

/** Decision "Reservation Pending?" (3.4 Student). */
export function isReservationPending(reservation) {
  return reservation.reservation_status === 'pending';
}

/** Last day the student can collect the book (the end of the hold), as YYYY-MM-DD. */
export function getLastPickupDate(reservation) {
  return new Date(reservation.hold_expires_at).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
}

/**
 * Decision "Valid Changes?" (3.3 Student). Returns { fieldName: message } — empty when valid.
 * Editable details: preferred pickup date (today … end of hold) and a short note.
 */
export function validateReservationChanges(reservationChanges, reservation) {
  const validationErrors = {};

  if (!isReservationPending(reservation)) {
    validationErrors.preferred_pickup_date = 'Only pending reservations can be changed.';
    return validationErrors;
  }

  const lastPickupDate = getLastPickupDate(reservation);
  const pickupDate = reservationChanges.preferred_pickup_date;
  if (!pickupDate) {
    validationErrors.preferred_pickup_date = 'Choose a pickup date.';
  } else if (getDayDifference(getLibraryTodayDateString(), pickupDate) < 0) {
    validationErrors.preferred_pickup_date = 'The pickup date cannot be in the past.';
  } else if (getDayDifference(pickupDate, lastPickupDate) < 0) {
    validationErrors.preferred_pickup_date = `Pick up by ${lastPickupDate} at the latest.`;
  }

  if ((reservationChanges.reservation_note || '').length > 300) {
    validationErrors.reservation_note = 'The note can be at most 300 characters.';
  }
  return validationErrors;
}

/** "Update Reservation Record" (3.3 Student). */
export async function updateReservationRecord(reservationId, reservationChanges) {
  const { data, error } = await supabaseClient.rpc('update_reservation_details', {
    p_reservation_id: reservationId,
    p_preferred_pickup_date: reservationChanges.preferred_pickup_date,
    p_reservation_note: reservationChanges.reservation_note || '',
  });
  if (error) throw error;
  return data;
}

/** "Cancel Reservation" + "Update Book Availability" (3.4 Student). */
export async function cancelReservation(reservationId) {
  const { data, error } = await supabaseClient.rpc('cancel_reservation', { p_reservation_id: reservationId });
  if (error) throw error;
  return data; // { reservation_id, reservation_status: 'cancelled' }
}

/* ---------------------------------------------------------------------
   3.4 Staff — Delete Reservation Record
   --------------------------------------------------------------------- */

/** "Delete Reservation Record" + "Update Book Availability" (3.4 Staff). */
export async function deleteReservationRecord(reservationId) {
  const { data, error } = await supabaseClient.rpc('delete_reservation_record', { p_reservation_id: reservationId });
  if (error) throw error;
  return data;
}

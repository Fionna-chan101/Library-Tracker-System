/**
 * History tab data — what each module's History tab shows, read straight from Supabase.
 * Every function returns a list of { date, activity, details, status, person } for js/core/history-view.js.
 *
 * Pass { userId } on a user's own pages to get only their rows; staff pages leave it out to see every user.
 * (Row Level Security also makes sure a student can never receive another user's rows.)
 * Each list is limited to the newest 200 rows per table, to keep the page fast on phones.
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { formatCurrency, formatDate, formatStatusLabel } from './user-interface-helpers.js';

const NEWEST_ROWS = 200;
const nowIso = () => new Date().toISOString();

/** "Nurul Huda (S2026009)" from a joined profiles row */
function personName(profile) {
  return profile ? `${profile.full_name} (${profile.library_identifier})` : '';
}

/** On a student's own pages, keep only that user's rows (staff pages leave userId empty to see everyone) */
function onlyFor(userId, query) {
  return userId ? query.eq('user_id', userId) : query;
}

/** Throw the first Supabase error, otherwise return the rows of each result */
function rowsOf(...queryResults) {
  const failedResult = queryResults.find((queryResult) => queryResult.error);
  if (failedResult) throw failedResult.error;
  return queryResults.map((queryResult) => queryResult.data || []);
}

/* ---------------- Module 1: My Profile / User Management ---------------- */
const ACCOUNT_ACTIVITY_LABELS = {
  account_registered: 'Account registered', signed_in: 'Signed in', profile_updated: 'Profile updated',
  password_changed: 'Password changed', status_changed: 'Account status changed', account_deactivated: 'Account deleted (deactivated)',
  account_reactivated: 'Account reactivated', saved_to_list: 'Saved to list', removed_from_list: 'Removed from saved list',
};

function accountActivityItem(activity) {
  return {
    date: activity.created_at,
    activity: ACCOUNT_ACTIVITY_LABELS[activity.activity_type] || formatStatusLabel(activity.activity_type),
    details: activity.activity_details + (activity.done_by_staff_id ? ' · by library staff' : ''),
    person: personName(activity.profiles),
  };
}

/** Student: sign-ins, profile changes, password changes, delete / reactivate */
export async function loadMyProfileHistory({ userId }) {
  const [activities] = rowsOf(await onlyFor(userId, supabaseClient.from('account_activity')
    .select('created_at, activity_type, activity_details, done_by_staff_id')
    .eq('module', 'profile').order('created_at', { ascending: false }).limit(NEWEST_ROWS)));
  return activities.map(accountActivityItem);
}

/** Staff: the same for every user, plus staff clock-in / clock-out */
export async function loadAllUsersHistory() {
  const [activities, shifts] = rowsOf(
    await supabaseClient.from('account_activity')
      .select('created_at, activity_type, activity_details, done_by_staff_id, profiles!account_activity_user_id_fkey(full_name, library_identifier)')
      .eq('module', 'profile').order('created_at', { ascending: false }).limit(NEWEST_ROWS),
    await supabaseClient.from('staff_attendance')
      .select('start_time, end_time, profiles(full_name, library_identifier)')
      .order('start_time', { ascending: false }).limit(NEWEST_ROWS),
  );
  return [
    ...activities.map(accountActivityItem),
    ...shifts.map((shift) => ({
      date: shift.start_time,
      activity: 'Staff clock-in',
      details: shift.end_time ? `Clocked out ${formatDate(shift.end_time)} at ${new Date(shift.end_time).toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' })}` : 'Still clocked in',
      status: shift.end_time ? 'completed' : 'active',
      person: personName(shift.profiles),
    })),
  ];
}

/* ---------------- Module 2: Catalog ---------------- */
const REPORT_CATEGORY_LABELS = {
  wrong_information: 'Wrong information', missing_item: 'Missing item', damaged_item: 'Damaged item', wrong_shelf: 'Wrong shelf', other: 'Other',
};

/** Book requests, issue reports and saved-list changes (staff: of every user; staff also see archived books) */
export async function loadCatalogHistory({ isStaff = false, userId = null } = {}) {
  const [requests, reports, savedListChanges, archivedBooks] = rowsOf(
    await onlyFor(userId, supabaseClient.from('acquisition_requests')
      .select('title, authors, request_status, staff_response, created_at, updated_at, profiles(full_name, library_identifier)')
      .order('updated_at', { ascending: false }).limit(NEWEST_ROWS)),
    await onlyFor(userId, supabaseClient.from('item_error_reports')
      .select('report_category, report_description, report_status, staff_response, created_at, updated_at, books(title), profiles(full_name, library_identifier)')
      .order('updated_at', { ascending: false }).limit(NEWEST_ROWS)),
    isStaff ? { data: [] } : await onlyFor(userId, supabaseClient.from('account_activity')
      .select('created_at, activity_type, activity_details, done_by_staff_id')
      .eq('module', 'catalog').order('created_at', { ascending: false }).limit(NEWEST_ROWS)),
    isStaff ? await supabaseClient.from('books').select('title, isbn, updated_at').eq('book_status', 'archived')
      .order('updated_at', { ascending: false }).limit(NEWEST_ROWS) : { data: [] },
  );
  return [
    ...requests.map((request) => ({
      date: request.updated_at || request.created_at,
      activity: 'Book acquisition request',
      details: `${request.title}${request.authors ? ` by ${request.authors}` : ''}${request.staff_response ? ` · Staff reply: ${request.staff_response}` : ''}`,
      status: request.request_status,
      person: personName(request.profiles),
    })),
    ...reports.map((report) => ({
      date: report.updated_at || report.created_at,
      activity: `Issue report: ${REPORT_CATEGORY_LABELS[report.report_category] || report.report_category}`,
      details: `${report.books?.title || 'General'}${report.staff_response ? ` · Staff reply: ${report.staff_response}` : ''}`,
      status: report.report_status,
      person: personName(report.profiles),
    })),
    ...savedListChanges.map(accountActivityItem),
    ...archivedBooks.map((book) => ({ date: book.updated_at, activity: 'Book record archived', details: `${book.title}${book.isbn ? ` (ISBN ${book.isbn})` : ''}`, status: 'archived' })),
  ];
}

/* ---------------- Module 3: Borrowing & Reservations ---------------- */
/** Returned or lost books, and reservations that were collected, cancelled or expired */
export async function loadBorrowingHistory({ userId = null } = {}) {
  const [borrowings, reservations] = rowsOf(
    await onlyFor(userId, supabaseClient.from('borrowings')
      .select('borrowed_at, due_date, returned_at, borrowing_status, book_items(item_barcode, books(title)), profiles!borrowings_user_id_fkey(full_name, library_identifier)')
      .in('borrowing_status', ['returned', 'lost']).order('borrowed_at', { ascending: false }).limit(NEWEST_ROWS)),
    await onlyFor(userId, supabaseClient.from('reservations')
      .select('reserved_at, updated_at, reservation_status, books(title), profiles!reservations_user_id_fkey(full_name, library_identifier)')
      .in('reservation_status', ['fulfilled', 'cancelled', 'expired']).order('updated_at', { ascending: false }).limit(NEWEST_ROWS)),
  );
  return [
    ...borrowings.map((borrowing) => ({
      date: borrowing.returned_at || borrowing.borrowed_at,
      activity: borrowing.borrowing_status === 'returned' ? 'Book returned' : 'Book reported lost',
      details: `${borrowing.book_items?.books?.title || 'Book'} (${borrowing.book_items?.item_barcode || '—'}) · borrowed ${formatDate(borrowing.borrowed_at)}, due ${formatDate(borrowing.due_date)}`,
      status: borrowing.borrowing_status,
      person: personName(borrowing.profiles),
    })),
    ...reservations.map((reservation) => ({
      date: reservation.updated_at || reservation.reserved_at,
      activity: { fulfilled: 'Reservation collected', cancelled: 'Reservation cancelled', expired: 'Reservation expired' }[reservation.reservation_status],
      details: `${reservation.books?.title || 'Book'} · reserved ${formatDate(reservation.reserved_at)}`,
      status: reservation.reservation_status,
      person: personName(reservation.profiles),
    })),
  ];
}

/* ---------------- Module 4: Fines & Payments ---------------- */
/** Fines that are paid, waived or cancelled, and payment requests that were answered or cancelled */
export async function loadFineHistory({ userId = null } = {}) {
  const [fines, paymentRequests, fineReports] = rowsOf(
    await onlyFor(userId, supabaseClient.from('fines')
      .select('fine_type, fine_amount, fine_reason, fine_status, issued_at, paid_at, updated_at, profiles!fines_user_id_fkey(full_name, library_identifier)')
      .in('fine_status', ['paid', 'waived', 'cancelled']).order('updated_at', { ascending: false }).limit(NEWEST_ROWS)),
    await onlyFor(userId, supabaseClient.from('payment_requests')
      .select('payment_amount, payment_method, payment_reference, request_status, created_at, reviewed_at, updated_at, profiles!payment_requests_user_id_fkey(full_name, library_identifier)')
      .in('request_status', ['approved', 'rejected', 'cancelled']).order('updated_at', { ascending: false }).limit(NEWEST_ROWS)),
    // Student fine reports that staff have answered (Resolved / Rejected)
    await onlyFor(userId, supabaseClient.from('fine_reports')
      .select('report_description, report_status, staff_response, updated_at, fines(fine_type, fine_amount), profiles(full_name, library_identifier)')
      .in('report_status', ['resolved', 'rejected']).order('updated_at', { ascending: false }).limit(NEWEST_ROWS)),
  );
  return [
    ...fines.map((fine) => ({
      date: fine.paid_at || fine.updated_at || fine.issued_at,
      activity: `${formatStatusLabel(fine.fine_type)} fine ${fine.fine_status}`,
      details: `${formatCurrency(fine.fine_amount)} · issued ${formatDate(fine.issued_at)}${fine.fine_reason ? ` · ${fine.fine_reason}` : ''}`,
      status: fine.fine_status,
      person: personName(fine.profiles),
    })),
    ...paymentRequests.map((paymentRequest) => ({
      date: paymentRequest.reviewed_at || paymentRequest.updated_at || paymentRequest.created_at,
      activity: paymentRequest.request_status === 'approved' ? 'Fine payment' : 'Payment request',
      details: `${formatCurrency(paymentRequest.payment_amount)} by ${formatStatusLabel(paymentRequest.payment_method)} · receipt ${paymentRequest.payment_reference}`,
      status: paymentRequest.request_status,
      person: personName(paymentRequest.profiles),
    })),
    ...fineReports.map((fineReport) => ({
      date: fineReport.updated_at,
      activity: `Fine report ${fineReport.report_status}`,
      details: `${fineReport.fines ? `${formatStatusLabel(fineReport.fines.fine_type)} fine ${formatCurrency(fineReport.fines.fine_amount)} · ` : ''}${fineReport.report_description}${fineReport.staff_response ? ` · Staff reply: ${fineReport.staff_response}` : ''}`,
      status: fineReport.report_status,
      person: personName(fineReport.profiles),
    })),
  ];
}

/* ---------------- Module 5: Facilities & Study Rooms ---------------- */
/** Room bookings that are over or cancelled (staff also see finished maintenance notices) */
export async function loadRoomBookingHistory({ isStaff = false, userId = null } = {}) {
  const [pastBookings, cancelledBookings, maintenancePeriods] = rowsOf(
    await onlyFor(userId, supabaseClient.from('facility_bookings')
      .select('booking_start, booking_end, booking_status, cancellation_reason, cancelled_by, cancelled_at, facilities(facility_name, facility_code), profiles!facility_bookings_user_id_fkey(full_name, library_identifier)')
      .neq('booking_status', 'cancelled').lt('booking_end', nowIso()).order('booking_end', { ascending: false }).limit(NEWEST_ROWS)),
    await onlyFor(userId, supabaseClient.from('facility_bookings')
      .select('booking_start, booking_end, booking_status, cancellation_reason, cancelled_by, cancelled_at, facilities(facility_name, facility_code), profiles!facility_bookings_user_id_fkey(full_name, library_identifier)')
      .eq('booking_status', 'cancelled').order('cancelled_at', { ascending: false }).limit(NEWEST_ROWS)),
    isStaff ? await supabaseClient.from('facility_maintenance_periods')
      .select('maintenance_start, maintenance_end, maintenance_issue, other_issue_details, facilities(facility_name)')
      .lt('maintenance_end', nowIso()).order('maintenance_end', { ascending: false }).limit(NEWEST_ROWS) : { data: [] },
  );
  const bookingTime = (booking) => `${formatDate(booking.booking_start)}, ${new Date(booking.booking_start).toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' })}–${new Date(booking.booking_end).toLocaleTimeString('en-MY', { hour: '2-digit', minute: '2-digit' })}`;
  return [
    ...pastBookings.map((booking) => ({
      date: booking.booking_end,
      activity: 'Room booking used',
      details: `${booking.facilities?.facility_name || 'Room'} · ${bookingTime(booking)}`,
      status: 'completed',
      person: personName(booking.profiles),
    })),
    ...cancelledBookings.map((booking) => ({
      date: booking.cancelled_at || booking.booking_start,
      activity: `Room booking cancelled${booking.cancelled_by ? ` (by ${booking.cancelled_by})` : ''}`,
      details: `${booking.facilities?.facility_name || 'Room'} · ${bookingTime(booking)}${booking.cancellation_reason ? ` · ${booking.cancellation_reason}` : ''}`,
      status: 'cancelled',
      person: personName(booking.profiles),
    })),
    ...maintenancePeriods.map((period) => ({
      date: period.maintenance_end,
      activity: 'Maintenance finished',
      details: `${period.facilities?.facility_name || 'Room'} · ${formatStatusLabel(period.maintenance_issue)}${period.other_issue_details ? ` (${period.other_issue_details})` : ''}`,
      status: 'completed',
    })),
  ];
}

/* ---------------- Module 6: Events & Workshops ---------------- */
/** Registrations for events that are over (attended or missed) or cancelled (staff also see past and cancelled events) */
export async function loadEventHistory({ isStaff = false, userId = null } = {}) {
  const [registrations, events] = rowsOf(
    await onlyFor(userId, supabaseClient.from('event_registrations')
      .select('registration_status, has_attended, attended_at, registered_at, cancellation_reason, cancelled_at, events!inner(event_title, event_code, event_start, event_end), profiles!event_registrations_user_id_fkey(full_name, library_identifier)')
      .order('registered_at', { ascending: false }).limit(NEWEST_ROWS)),
    isStaff ? await supabaseClient.from('events')
      .select('event_title, event_code, event_start, event_end, event_status, cancellation_reason, cancelled_at')
      .or(`event_status.eq.cancelled,event_end.lt.${nowIso()}`).order('event_start', { ascending: false }).limit(NEWEST_ROWS) : { data: [] },
  );
  return [
    ...registrations
      .filter((registration) => registration.registration_status === 'cancelled' || new Date(registration.events.event_end) < new Date())
      .map((registration) => {
        const isCancelled = registration.registration_status === 'cancelled';
        return {
          date: isCancelled ? (registration.cancelled_at || registration.registered_at) : registration.events.event_end,
          activity: isCancelled ? 'Registration cancelled' : (registration.has_attended ? 'Event attended' : 'Event missed'),
          details: `${registration.events.event_title} (${registration.events.event_code || '—'}) · ${formatDate(registration.events.event_start)}${isCancelled && registration.cancellation_reason ? ` · ${registration.cancellation_reason}` : ''}`,
          status: isCancelled ? 'cancelled' : (registration.has_attended ? 'attended' : 'missed'),
          person: personName(registration.profiles),
        };
      }),
    ...events.map((event) => ({
      date: event.event_status === 'cancelled' ? (event.cancelled_at || event.event_start) : event.event_end,
      activity: event.event_status === 'cancelled' ? 'Event cancelled' : 'Event held',
      details: `${event.event_title} (${event.event_code || '—'}) · ${formatDate(event.event_start)}${event.cancellation_reason ? ` · ${event.cancellation_reason}` : ''}`,
      status: event.event_status === 'cancelled' ? 'cancelled' : 'completed',
    })),
  ];
}

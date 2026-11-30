/**
 * =====================================================================
 * MODULE 5 — Facility & Study Room Booking
 * Data and validation for flowcharts 5.1 – 5.5 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   5.1 Student Create Room Booking        → retrieveFacilities, checkSelectedRoomStillAvailable, bookRoom
 *   5.1 Staff   Add New Room               → validateRoomDetails, checkRoomNameAndLocation, createNewRoom
 *   5.2 Both    View Room Availability     → retrieveFacilities, retrieveRoomTimeslots, buildTimeslotRows
 *   5.3 Student Edit Booking Date & Time   → retrieveRoomTimeslots, updateBookingPeriod
 *   5.3 Staff   Maintenance Notice         → createMaintenanceNotice
 *   5.4 Student Cancel Room Booking        → cancelRoomBooking
 *   5.4 Staff   Delete Room Booking        → retrieveBookingsForDate, deleteRoomBooking
 *   5.5 Both    Digital Map                → retrieveFacilities, MAP_LEVELS, STATIC_FLOOR_ZONES
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { createLibraryTimestamp } from '../core/user-interface-helpers.js';

export const FACILITY_TYPE_LABELS = {
  study_room: 'Study room', discussion_room: 'Discussion room', computer_lab: 'Computer lab', quiet_zone: 'Quiet zone', event_hall: 'Event hall',
};
export const MAINTENANCE_ISSUE_LABELS = {
  air_conditioning: 'Air-conditioning', electrical_and_lighting: 'Electrical & lighting', projector_or_screen: 'Projector or screen',
  furniture: 'Furniture', cleaning: 'Cleaning', others: 'Others',
};
export const MAP_LEVELS = [1, 2, 3];
export const MAXIMUM_BOOKING_DAYS_AHEAD = 14;

/** Fixed parts of each floor on the digital map (not rooms, just for orientation). Positions are % of the map. */
export const STATIC_FLOOR_ZONES = {
  1: [
    { label: 'Book stacks A–B', left: 2, top: 36, width: 78, height: 24, isShelf: true },
    { label: 'Service counter', left: 36, top: 66, width: 26, height: 14 },
    { label: '⬇ Entrance', left: 40, top: 86, width: 18, height: 10 },
  ],
  2: [
    { label: 'Book stacks C–F', left: 2, top: 36, width: 96, height: 24, isShelf: true },
    { label: 'Open reading area', left: 2, top: 66, width: 60, height: 30 },
    { label: 'Lifts & stairs', left: 66, top: 66, width: 32, height: 30 },
  ],
  3: [
    { label: 'Journals & theses', left: 2, top: 36, width: 96, height: 24, isShelf: true },
    { label: 'Lifts & stairs', left: 66, top: 66, width: 32, height: 30 },
  ],
};

/* ---------------------------------------------------------------------
   Shared: "Check / Retrieve data from Facility & Study Room Database"
   --------------------------------------------------------------------- */

/** All rooms and zones, by level then name. */
export async function retrieveFacilities() {
  const { data: facilities, error } = await supabaseClient.from('facilities').select('*').order('floor_level').order('facility_name');
  if (error) throw error;
  return facilities;
}

/** Booked and maintenance periods for one day (times only — students never see who booked). */
export async function retrieveRoomTimeslots(dateString) {
  const { data: scheduleRows, error } = await supabaseClient.rpc('get_facility_schedule', { p_booking_date: dateString });
  if (error) throw error;
  return scheduleRows || [];
}

/** The library's opening hours as a list, e.g. [8, 9, …, 21]. */
export function getOpeningHours(libraryPolicies) {
  const openingHours = [];
  for (let hour = libraryPolicies.library_opening_hour; hour < libraryPolicies.library_closing_hour; hour++) {
    openingHours.push(hour);
  }
  return openingHours;
}

/** State of one hour for one room: 'free', 'booked', 'mine', 'maintenance' or 'past'. */
export function getSlotState(scheduleRows, facilityId, dateString, hour) {
  const slotStart = new Date(createLibraryTimestamp(dateString, hour));
  const slotEnd = new Date(slotStart.getTime() + 60 * 60 * 1000);
  for (const scheduleRow of scheduleRows) {
    const overlapsThisHour = scheduleRow.facility_id === facilityId
      && new Date(scheduleRow.slot_start) < slotEnd && new Date(scheduleRow.slot_end) > slotStart;
    if (!overlapsThisHour) continue;
    if (scheduleRow.slot_type === 'maintenance') return 'maintenance';
    return scheduleRow.is_my_booking ? 'mine' : 'booked';
  }
  if (slotStart <= new Date()) return 'past';
  return 'free';
}

/** Rows for a timeslot table: one row per bookable room, one state per opening hour. */
export function buildTimeslotRows(facilities, scheduleRows, dateString, libraryPolicies) {
  const timeslotRows = [];
  for (const facility of facilities) {
    if (!facility.is_bookable) continue;
    const slotStates = [];
    for (const hour of getOpeningHours(libraryPolicies)) {
      let slotState = getSlotState(scheduleRows, facility.id, dateString, hour);
      if (facility.facility_status !== 'available') slotState = 'maintenance';
      slotStates.push({ hour, slotState });
    }
    timeslotRows.push({ facility, slotStates });
  }
  return timeslotRows;
}

/** Rooms of one type ('' means every type). */
export function filterFacilitiesByRoomType(facilities, roomType) {
  if (!roomType) return facilities;
  return facilities.filter((facility) => facility.facility_type === roomType);
}

/* ---------------------------------------------------------------------
   5.1 Student — Create Room Booking
   --------------------------------------------------------------------- */

/** Decision "Is Selected Room Still Available?" — checks fresh data from the database. Returns { isAvailable, reason }. */
export async function checkSelectedRoomStillAvailable(facilityId, dateString, startHour, durationHours) {
  const latestScheduleRows = await retrieveRoomTimeslots(dateString);
  for (let hour = startHour; hour < startHour + durationHours; hour++) {
    const slotState = getSlotState(latestScheduleRows, facilityId, dateString, hour);
    if (slotState === 'booked' || slotState === 'mine') return { isAvailable: false, reason: `the ${hour}:00 slot is already booked` };
    if (slotState === 'maintenance') return { isAvailable: false, reason: `the ${hour}:00 slot is closed for maintenance` };
    if (slotState === 'past') return { isAvailable: false, reason: `the ${hour}:00 slot has already passed` };
  }
  return { isAvailable: true, reason: '' };
}

/** "Book Room" + "Update Booked Room to Facility & Study Room Database". Returns the new booking id. */
export async function bookRoom(facilityId, dateString, startHour, durationHours, bookingPurpose) {
  const { data: newBookingId, error } = await supabaseClient.rpc('book_facility', {
    p_facility_id: facilityId,
    p_booking_start: createLibraryTimestamp(dateString, startHour),
    p_booking_end: createLibraryTimestamp(dateString, startHour + durationHours),
    p_booking_purpose: bookingPurpose || null,
  });
  if (error) throw error;
  return newBookingId;
}

/** True when the database said the room was taken (the "No" branch of "Is Selected Room Still Available?"). */
export function isRoomAlreadyBookedError(bookingError) {
  return /already booked/i.test(bookingError?.message || '');
}

/* ---------------------------------------------------------------------
   5.3 / 5.4 Student — My bookings
   --------------------------------------------------------------------- */

/** The student's upcoming confirmed bookings and their recently cancelled ones (with the reason). */
export async function retrieveOwnBookings(userId) {
  const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();
  const { data: bookings, error } = await supabaseClient
    .from('facility_bookings')
    .select('id, facility_id, booking_start, booking_end, booking_purpose, booking_status, cancellation_reason, cancelled_by, facilities(facility_name, facility_code, floor_level)')
    .eq('user_id', userId)
    .gt('booking_end', twoWeeksAgo)
    .order('booking_start');
  if (error) throw error;
  const now = new Date();
  return {
    upcomingBookings: bookings.filter((booking) => booking.booking_status === 'confirmed' && new Date(booking.booking_end) > now),
    cancelledBookings: bookings.filter((booking) => booking.booking_status === 'cancelled'),
  };
}

/** 5.3 Student: "Update Selected Period to Facility & Study Room Timeslots". */
export async function updateBookingPeriod(bookingId, dateString, startHour, durationHours) {
  const { data, error } = await supabaseClient.rpc('update_facility_booking_time', {
    p_booking_id: bookingId,
    p_booking_start: createLibraryTimestamp(dateString, startHour),
    p_booking_end: createLibraryTimestamp(dateString, startHour + durationHours),
  });
  if (error) throw error;
  return data;
}

/** 5.4 Student: "Delete Selected Booking" (kept as cancelled, with the student's reason). */
export async function cancelRoomBooking(bookingId, cancellationReason) {
  const { data, error } = await supabaseClient.rpc('cancel_facility_booking', {
    p_booking_id: bookingId,
    p_cancellation_reason: cancellationReason,
  });
  if (error) throw error;
  return data;
}

/** "Write reason of deletion" must say something. Returns an error message or ''. */
export function validateReason(reasonText) {
  if ((reasonText || '').trim().length < 3) return 'Please write the reason (at least 3 characters).';
  return '';
}

/* ---------------------------------------------------------------------
   5.1 Staff — Add New Facilities & Study Room
   --------------------------------------------------------------------- */

/** Decision "All Details Valid?" (5.1 Staff). Returns { fieldName: message } — empty when valid. */
export function validateRoomDetails(roomDetails) {
  const validationErrors = {};
  const capacity = Number(roomDetails.capacity);
  if ((roomDetails.facility_name || '').trim().length < 3) validationErrors.facility_name = 'Enter a room name (at least 3 characters).';
  if (!FACILITY_TYPE_LABELS[roomDetails.facility_type]) validationErrors.facility_type = 'Choose a room type.';
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) validationErrors.capacity = 'Capacity must be a whole number from 1 to 200.';
  if ((roomDetails.amenities || '').trim().length < 3) validationErrors.amenities = 'List the equipment in the room.';
  if (!MAP_LEVELS.includes(Number(roomDetails.floor_level))) validationErrors.floor_level = 'Choose level 1, 2 or 3.';
  if ((roomDetails.facility_location || '').trim().length < 3) validationErrors.facility_location = 'Describe where the room is (e.g. North wing, room 8).';
  return validationErrors;
}

/** "Check Facilities & Study Room Database" → { isNameUsed, isLocationUsed }. */
export async function checkRoomNameAndLocation(roomDetails) {
  const { data, error } = await supabaseClient.rpc('check_room_name_and_location', {
    p_facility_name: roomDetails.facility_name,
    p_floor_level: Number(roomDetails.floor_level),
    p_facility_location: roomDetails.facility_location,
  });
  if (error) throw error;
  return { isNameUsed: data.is_name_used, isLocationUsed: data.is_location_used };
}

/** "Create New Room" → "Update New Room Facility ID" → "Update New Room to Facility & Study Room Database". */
export async function createNewRoom(roomDetails) {
  const { data, error } = await supabaseClient.rpc('create_facility_room', {
    p_facility_name: roomDetails.facility_name,
    p_facility_type: roomDetails.facility_type,
    p_capacity: Number(roomDetails.capacity),
    p_equipment: roomDetails.amenities,
    p_floor_level: Number(roomDetails.floor_level),
    p_facility_location: roomDetails.facility_location,
  });
  if (error) throw error;
  return data; // { facility_id, facility_code }
}

/* ---------------------------------------------------------------------
   5.3 Staff — Maintenance Notice for Students
   --------------------------------------------------------------------- */

/**
 * "Check Facilities & Study Room Database" → "Did selected period bump any bookings?" → "Auto Inform students"
 * → "Update Selected Period to Facility & Study Room Timeslots" (all in one database transaction).
 * Returns { maintenance_id, bumped_booking_count, issue_text }.
 */
export async function createMaintenanceNotice(noticeDetails) {
  const { data, error } = await supabaseClient.rpc('create_maintenance_notice', {
    p_facility_id: noticeDetails.facility_id,
    p_maintenance_start: createLibraryTimestamp(noticeDetails.maintenance_date, Number(noticeDetails.start_hour)),
    p_maintenance_end: createLibraryTimestamp(noticeDetails.maintenance_date, Number(noticeDetails.end_hour)),
    p_maintenance_issue: noticeDetails.maintenance_issue,
    p_other_issue_details: noticeDetails.maintenance_issue === 'others' ? noticeDetails.other_issue_details : null,
  });
  if (error) throw error;
  return data;
}

/** Maintenance periods that have not finished yet (staff list). */
export async function retrieveUpcomingMaintenancePeriods() {
  const { data, error } = await supabaseClient
    .from('facility_maintenance_periods')
    .select('*, facilities(facility_name, floor_level)')
    .gt('maintenance_end', new Date().toISOString())
    .order('maintenance_start');
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   5.4 Staff — Delete Room Booking
   --------------------------------------------------------------------- */

/** All bookings that start on one day, optionally for one room and one status. */
export async function retrieveBookingsForDate(dateString, facilityId, bookingStatus) {
  let bookingsQuery = supabaseClient
    .from('facility_bookings')
    .select('*, facilities(facility_name, facility_code), profiles(full_name, library_identifier)')
    .gte('booking_start', createLibraryTimestamp(dateString, 0))
    .lt('booking_start', new Date(new Date(createLibraryTimestamp(dateString, 0)).getTime() + 24 * 60 * 60 * 1000).toISOString())
    .order('booking_start');
  if (facilityId) bookingsQuery = bookingsQuery.eq('facility_id', facilityId);
  if (bookingStatus) bookingsQuery = bookingsQuery.eq('booking_status', bookingStatus);
  const { data, error } = await bookingsQuery;
  if (error) throw error;
  return data;
}

/** "Delete Selected Booking" → "Inform Students with Selected Booking". */
export async function deleteRoomBooking(bookingId, deletionReason) {
  const { data, error } = await supabaseClient.rpc('delete_facility_booking', {
    p_booking_id: bookingId,
    p_deletion_reason: deletionReason,
  });
  if (error) throw error;
  return data;
}

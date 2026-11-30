/**
 * =====================================================================
 * MODULE 6 — Events & Workshops
 * Data and validation for flowcharts 6.1 – 6.4 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   6.1 Student Register for Event         → retrieveUpcomingEvents, isEventCapacityStillAvailable, registerForEvent
 *   6.1 Staff   Host Event                 → validateEventDetails, createNewEvent
 *   6.2 Student View Event Details         → retrieveEventsAndMyRegistrations, findSearchedEvents
 *   6.2 Staff   View Events & Registrations→ retrieveEventsAndRegistrationCounts, findSearchedEvents, retrieveEventRegistrationRecords
 *   6.3 Student Event Feedback             → retrieveFeedbackEvents, validateFeedback, sendFeedbackToStaff
 *   6.3 Staff   Edit Event Details         → validateEventDetails, updateEventDetails
 *   6.4 Student Cancel Registrations       → retrieveCancellableRegistrations, cancelSelectedRegistrations
 *   6.4 Staff   Cancel Event               → cancelSelectedEvent
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { fromLibraryDateTimeInputValue } from '../core/user-interface-helpers.js';

export const EVENT_CATEGORY_LABELS = {
  workshop: 'Workshop', talk: 'Talk', book_club: 'Book club', exhibition: 'Exhibition', orientation: 'Orientation', other: 'Other',
};
const MAXIMUM_EVENT_CAPACITY = 1000;

/* ---------------------------------------------------------------------
   Shared: "Check / Retrieve data from Events & Registrations Database"
   --------------------------------------------------------------------- */

/** Number of registered students per event id (no names, so students can read it). */
export async function retrieveRegistrationCounts() {
  const { data, error } = await supabaseClient.rpc('get_event_registration_counts');
  if (error) throw error;
  const registeredCountByEventId = new Map();
  for (const countRow of data || []) registeredCountByEventId.set(countRow.event_id, Number(countRow.registered_count));
  return registeredCountByEventId;
}

/** The signed-in student's registrations, by event id. */
export async function retrieveMyRegistrations(userId) {
  const { data, error } = await supabaseClient
    .from('event_registrations')
    .select('event_id, registration_status, has_attended, cancellation_reason')
    .eq('user_id', userId);
  if (error) throw error;
  const myRegistrationByEventId = new Map();
  for (const registration of data) myRegistrationByEventId.set(registration.event_id, registration);
  return myRegistrationByEventId;
}

/** Every event, newest start first. */
export async function retrieveAllEvents() {
  const { data, error } = await supabaseClient.from('events').select('*').order('event_start', { ascending: false });
  if (error) throw error;
  return data;
}

/** Decision "Searched Event Found?" — events whose title, ID, speaker or venue contains the search text. */
export function findSearchedEvents(events, searchText) {
  const cleanedSearchText = (searchText || '').trim().toLowerCase();
  if (!cleanedSearchText) return [];
  const foundEvents = [];
  for (const libraryEvent of events) {
    const searchableText = [libraryEvent.event_title, libraryEvent.event_code, libraryEvent.event_speaker, libraryEvent.event_venue].join(' ').toLowerCase();
    if (searchableText.includes(cleanedSearchText)) foundEvents.push(libraryEvent);
  }
  return foundEvents;
}

/* ---------------------------------------------------------------------
   6.1 Student — Register for Event
   --------------------------------------------------------------------- */

/** Scheduled events that have not started yet, soonest first. */
export async function retrieveUpcomingEvents() {
  const { data, error } = await supabaseClient
    .from('events')
    .select('*')
    .eq('event_status', 'scheduled')
    .gt('event_start', new Date().toISOString())
    .order('event_start');
  if (error) throw error;
  return data;
}

/** Decision "Is Event Capacity Still Available?" — uses fresh counts from the database. */
export async function isEventCapacityStillAvailable(libraryEvent) {
  const latestCounts = await retrieveRegistrationCounts();
  const registeredCount = latestCounts.get(libraryEvent.id) || 0;
  return registeredCount < libraryEvent.event_capacity;
}

/** "Register for Event" + "Update Events & Registrations Database". */
export async function registerForEvent(eventId) {
  const { error } = await supabaseClient.rpc('register_for_event', { p_event_id: eventId });
  if (error) throw error;
}

/** True when the database said the event filled up (the "No" branch of the capacity decision). */
export function isEventFullError(registrationError) {
  return /capacity is full/i.test(registrationError?.message || '');
}

/* ---------------------------------------------------------------------
   6.1 Staff — Host Event / 6.3 Staff — Edit Event Details
   --------------------------------------------------------------------- */

/**
 * Decision "All Details Valid?" for 6.1 Staff and 6.3 Staff.
 * Returns { fieldName: message } — empty when valid. existingEvent is null when hosting a new event.
 */
export function validateEventDetails(eventDetails, existingEvent = null, registeredCount = 0) {
  const validationErrors = {};
  const capacity = Number(eventDetails.event_capacity);
  if ((eventDetails.event_title || '').trim().length < 5) validationErrors.event_title = 'Enter a title (at least 5 characters).';
  if ((eventDetails.event_speaker || '').trim().length < 3) validationErrors.event_speaker = "Enter the speaker's name.";
  if ((eventDetails.event_description || '').trim().length < 20) validationErrors.event_description = 'Describe the event (at least 20 characters).';
  if (!Number.isInteger(capacity) || capacity < 1 || capacity > MAXIMUM_EVENT_CAPACITY) {
    validationErrors.event_capacity = `Capacity must be a whole number from 1 to ${MAXIMUM_EVENT_CAPACITY}.`;
  } else if (capacity < registeredCount) {
    validationErrors.event_capacity = `Capacity cannot be lower than the ${registeredCount} student(s) already registered.`;
  }

  // Date & Time: a date, a start time and an end time later the same day
  if (!eventDetails.event_date) validationErrors.event_date = 'Choose a date.';
  if (!eventDetails.start_time || !eventDetails.end_time) {
    validationErrors.start_time = 'Enter the start and end time.';
  } else if (eventDetails.end_time <= eventDetails.start_time) {
    validationErrors.start_time = 'The event must end after it starts.';
  }
  if (!validationErrors.event_date && !validationErrors.start_time) {
    const eventStart = new Date(fromLibraryDateTimeInputValue(`${eventDetails.event_date}T${eventDetails.start_time}`));
    const isStartChanged = !existingEvent || eventStart.getTime() !== new Date(existingEvent.event_start).getTime();
    if (isStartChanged && eventStart <= new Date()) validationErrors.event_date = 'The event must start in the future.';
  }
  return validationErrors;
}

/** Turns the form's date + times into the values the database functions expect. */
function toEventParameters(eventDetails) {
  return {
    p_event_title: eventDetails.event_title,
    p_event_speaker: eventDetails.event_speaker,
    p_event_description: eventDetails.event_description,
    p_event_capacity: Number(eventDetails.event_capacity),
    p_event_start: fromLibraryDateTimeInputValue(`${eventDetails.event_date}T${eventDetails.start_time}`),
    p_event_end: fromLibraryDateTimeInputValue(`${eventDetails.event_date}T${eventDetails.end_time}`),
    p_event_category: eventDetails.event_category,
    p_event_venue: eventDetails.event_venue,
  };
}

/** "Create New Event" → "Update New Event ID" → "Update New Event to Event & Registrations Database". */
export async function createNewEvent(eventDetails) {
  const { data, error } = await supabaseClient.rpc('create_event', toEventParameters(eventDetails));
  if (error) throw error;
  return data; // { event_id, event_code }
}

/** 6.3 Staff: "Update Event Details". */
export async function updateEventDetails(eventId, eventDetails) {
  const { data, error } = await supabaseClient.rpc('update_event_details', { p_event_id: eventId, ...toEventParameters(eventDetails) });
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   6.2 Staff — Event & Registrations Records
   --------------------------------------------------------------------- */

/** "Display Event & Registrations Records": registrations (with names) and feedback for one event. */
export async function retrieveEventRegistrationRecords(eventId) {
  const [registrationsResult, feedbackResult] = await Promise.all([
    supabaseClient.from('event_registrations')
      .select('*, profiles(full_name, library_identifier, email)')
      .eq('event_id', eventId)
      .order('registered_at'),
    supabaseClient.from('event_feedback')
      .select('feedback_rating, feedback_comment, created_at, profiles(full_name)')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false }),
  ]);
  if (registrationsResult.error) throw registrationsResult.error;
  if (feedbackResult.error) throw feedbackResult.error;
  return { registrations: registrationsResult.data, feedbackRows: feedbackResult.data };
}

/* ---------------------------------------------------------------------
   6.3 Student — Event Feedback
   --------------------------------------------------------------------- */

/** "Select Registered or Participated Events": ended events the student registered for or attended, with any feedback already sent. */
export async function retrieveFeedbackEvents(userId) {
  const { data, error } = await supabaseClient
    .from('event_registrations')
    .select('registration_status, has_attended, events!inner(id, event_code, event_title, event_start, event_end, event_status)')
    .eq('user_id', userId)
    .lt('events.event_end', new Date().toISOString());
  if (error) throw error;
  const { data: myFeedback, error: feedbackError } = await supabaseClient
    .from('event_feedback').select('event_id, feedback_rating, feedback_comment').eq('user_id', userId);
  if (feedbackError) throw feedbackError;

  const feedbackByEventId = new Map();
  for (const feedback of myFeedback) feedbackByEventId.set(feedback.event_id, feedback);
  const feedbackEvents = [];
  for (const registration of data) {
    if (registration.registration_status !== 'registered' && !registration.has_attended) continue;
    feedbackEvents.push({ ...registration.events, hasAttended: registration.has_attended, myFeedback: feedbackByEventId.get(registration.events.id) || null });
  }
  feedbackEvents.sort((firstEvent, secondEvent) => new Date(secondEvent.event_start) - new Date(firstEvent.event_start));
  return feedbackEvents;
}

/** Decision "All Details Valid?" (6.3 Student). Returns { fieldName: message } — empty when valid. */
export function validateFeedback(feedbackDetails) {
  const validationErrors = {};
  const rating = Number(feedbackDetails.feedback_rating);
  const commentLength = (feedbackDetails.feedback_comment || '').trim().length;
  if (!feedbackDetails.event_id) validationErrors.event_id = 'Select an event.';
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) validationErrors.feedback_rating = 'Choose a rating from 1 to 5 stars.';
  if (commentLength < 10 || commentLength > 1000) validationErrors.feedback_comment = 'Write between 10 and 1000 characters.';
  return validationErrors;
}

/** "Send Feedback to Staff". */
export async function sendFeedbackToStaff(feedbackDetails) {
  const { data, error } = await supabaseClient.rpc('send_event_feedback', {
    p_event_id: feedbackDetails.event_id,
    p_feedback_rating: Number(feedbackDetails.feedback_rating),
    p_feedback_comment: feedbackDetails.feedback_comment,
  });
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   6.4 Student — Cancel Registrations / 6.4 Staff — Cancel Event
   --------------------------------------------------------------------- */

/** "Select Registered Events": the student's registrations for events that have not started. */
export async function retrieveCancellableRegistrations(userId) {
  const { data, error } = await supabaseClient
    .from('event_registrations')
    .select('event_id, registered_at, events!inner(event_code, event_title, event_start, event_end, event_venue, event_status)')
    .eq('user_id', userId)
    .eq('registration_status', 'registered')
    .gt('events.event_start', new Date().toISOString());
  if (error) throw error;
  return data.filter((registration) => registration.events.event_status === 'scheduled')
    .sort((firstRegistration, secondRegistration) => new Date(firstRegistration.events.event_start) - new Date(secondRegistration.events.event_start));
}

/** "Cancel Selected Registrations". Returns how many were cancelled. */
export async function cancelSelectedRegistrations(eventIds, cancellationReason) {
  const { data: cancelledCount, error } = await supabaseClient.rpc('cancel_event_registrations', {
    p_event_ids: eventIds,
    p_cancellation_reason: cancellationReason,
  });
  if (error) throw error;
  return cancelledCount;
}

/** "Delete Selected Event" (kept as cancelled with the reason, so registered students can see it). */
export async function cancelSelectedEvent(eventId, cancellationReason) {
  const { data, error } = await supabaseClient.rpc('cancel_event', { p_event_id: eventId, p_cancellation_reason: cancellationReason });
  if (error) throw error;
  return data; // { event_id, registered_count }
}

/** "Write reason of Cancellation" must say something. Returns an error message or ''. */
export function validateCancellationReason(reasonText, minimumLength = 3) {
  if ((reasonText || '').trim().length < minimumLength) return `Please write the reason (at least ${minimumLength} characters).`;
  return '';
}

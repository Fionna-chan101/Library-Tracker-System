/**
 * MODULE 6 — Events & Workshops (students; staff see the event details tab only)
 *   6.1 Student  Register Events & Workshops
 *   6.2 Student  View Event Details
 *   6.3 Student  Event Feedback
 *   6.4 Student  Cancel Registrations
 * Staff host, edit and cancel events on Event Management (6.1 – 6.4 Staff).
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  EVENT_CATEGORY_LABELS, cancelSelectedRegistrations, findSearchedEvents, isEventCapacityStillAvailable, isEventFullError,
  registerForEvent, retrieveAllEvents, retrieveCancellableRegistrations, retrieveFeedbackEvents, retrieveMyRegistrations,
  retrieveRegistrationCounts, retrieveUpcomingEvents, sendFeedbackToStaff, validateCancellationReason, validateFeedback,
} from '../../modules/module-6-events-and-workshops.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, formatDate, formatTime, getErrorMessage, icon,
  refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast, waitForAnswerButton,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadEventHistory } from '../../core/history-sources.js';

// Start → Student Opens Events & Workshops
const userProfile = await startProtectedPage({ activePageKey: 'events', pageTitle: 'Events & Workshops' });
const isStaffUser = isStaffProfile(userProfile);
const { selectTab } = setupTabs(document.getElementById('event-tabs'));
if (isStaffUser) {
  // Staff manage events on Event Management; here they can look events up
  document.getElementById('manage-events-link').hidden = false;
  for (const tabId of ['register-tab', 'cancel-registrations-tab', 'feedback-tab']) document.getElementById(tabId).hidden = true;
  selectTab(document.getElementById('details-tab'));
} else if (window.location.hash === '#feedback') {
  selectTab(document.getElementById('feedback-tab'));
} else if (window.location.hash === '#my-registrations') {
  selectTab(document.getElementById('cancel-registrations-tab'));
}

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function formatEventWhen(libraryEvent) {
  return `${formatDate(libraryEvent.event_start)}, ${formatTime(libraryEvent.event_start)}–${formatTime(libraryEvent.event_end)}`;
}

/** One event card. actionHtml is the button or badge at the bottom. */
function renderEventCard(libraryEvent, registeredCount, actionHtml) {
  const capacityPercentage = Math.min(100, Math.round((registeredCount / libraryEvent.event_capacity) * 100));
  return `
    <article class="card event-card" aria-labelledby="event-title-${libraryEvent.id}">
      <div class="cluster" style="gap:0.4rem">
        <span class="chip">${escapeHtml(EVENT_CATEGORY_LABELS[libraryEvent.event_category] || libraryEvent.event_category)}</span>
        ${libraryEvent.event_code ? `<span class="chip">${escapeHtml(libraryEvent.event_code)}</span>` : ''}
        ${libraryEvent.event_status !== 'scheduled' ? createStatusBadge(libraryEvent.event_status) : ''}
      </div>
      <h3 id="event-title-${libraryEvent.id}" style="margin:0.35rem 0 0.2rem">${escapeHtml(libraryEvent.event_title)}</h3>
      <p class="text-muted" style="font-size:0.85rem;margin:0">${formatEventWhen(libraryEvent)} · ${escapeHtml(libraryEvent.event_venue || 'Library')}</p>
      ${libraryEvent.event_speaker ? `<p style="font-size:0.85rem;margin:0">${icon('mic')} ${escapeHtml(libraryEvent.event_speaker)}</p>` : ''}
      <p style="font-size:0.9rem;margin:0">${escapeHtml(libraryEvent.event_description || '')}</p>
      ${libraryEvent.event_status === 'cancelled' && libraryEvent.cancellation_reason ? `<div class="notice is-warning">${icon('calendar-x')}<p>Cancelled: ${escapeHtml(libraryEvent.cancellation_reason)}</p></div>` : ''}
      <div>
        <div class="cluster-between" style="font-size:0.8rem;margin-bottom:0.3rem"><span class="text-muted">${registeredCount} of ${libraryEvent.event_capacity} seats taken</span></div>
        <div class="capacity-bar" role="progressbar" aria-valuenow="${registeredCount}" aria-valuemin="0" aria-valuemax="${libraryEvent.event_capacity}" aria-label="Seats taken"><span style="width:${capacityPercentage}%"></span></div>
      </div>
      <div class="cluster" style="margin-top:auto">${actionHtml}</div>
    </article>`;
}

/* =====================================================================
   Flowchart 6.1 Student — Register Events & Workshops
   Select Register → Check Events & Registrations Database → Select Event → Is Event Capacity Still Available?
     No  → Display Event Capacity is Full → back to Select Event
     Yes → Register for Event → Update Events & Registrations Database → Display Event Registration Success → End
   ===================================================================== */
const registerEventsGrid = document.getElementById('register-events-grid');
let registerRunNumber = 0;   // a newer run (after a change) makes an older run stop waiting

async function registerForEventsFlow() {
  registerRunNumber += 1;
  const thisRunNumber = registerRunNumber;
  registerEventsGrid.innerHTML = renderLoadingState('Loading events…');

  // Check Events & Registrations Database
  const [upcomingEvents, registeredCountByEventId, myRegistrationByEventId] = await Promise.all([
    retrieveUpcomingEvents(), retrieveRegistrationCounts(), retrieveMyRegistrations(userProfile.id),
  ]);
  if (thisRunNumber !== registerRunNumber) return;
  if (upcomingEvents.length === 0) {
    registerEventsGrid.innerHTML = `<div style="grid-column:1/-1">${renderEmptyState({ iconName: 'calendar-x', title: 'No upcoming events yet' })}</div>`;
    return refreshIcons();
  }
  registerEventsGrid.innerHTML = upcomingEvents.map((libraryEvent) => {
    const isRegistered = myRegistrationByEventId.get(libraryEvent.id)?.registration_status === 'registered';
    const actionHtml = isRegistered
      ? '<span class="status-badge is-success">You\'re registered</span>'
      : `<button class="button button-primary button-small" data-answer="${libraryEvent.id}">${icon('calendar-plus')} Register</button>`;
    return renderEventCard(libraryEvent, registeredCountByEventId.get(libraryEvent.id) || 0, actionHtml);
  }).join('');
  refreshIcons();

  // The "No" arrow of "Is Event Capacity Still Available?" returns to this loop
  while (true) {
    // Input: Select Event
    const selectedEventId = await waitForAnswerButton(registerEventsGrid);
    if (thisRunNumber !== registerRunNumber) return;
    const selectedEvent = upcomingEvents.find((libraryEvent) => libraryEvent.id === selectedEventId);
    const registerButton = registerEventsGrid.querySelector(`[data-answer="${selectedEventId}"]`);
    setButtonLoading(registerButton, true, 'Checking…');

    // Decision: Is Event Capacity Still Available?
    if (!(await isEventCapacityStillAvailable(selectedEvent))) {
      // No → Display Event Capacity is Full → back to Select Event
      setButtonLoading(registerButton, false);
      showToast(`Event capacity is full: "${selectedEvent.event_title}". Please select another event.`, 'error');
      continue;
    }

    try {
      // Yes → Register for Event → Update Events & Registrations Database
      await registerForEvent(selectedEvent.id);
    } catch (registrationError) {
      setButtonLoading(registerButton, false);
      // The last seat may have gone a moment ago — still the "No" branch
      if (isEventFullError(registrationError)) showToast(`Event capacity is full: "${selectedEvent.event_title}". Please select another event.`, 'error');
      else showToast(getErrorMessage(registrationError), 'error');
      continue;
    }

    // Output: Display Event Registration Success → End
    showToast(`Registration successful: ${selectedEvent.event_title}, ${formatEventWhen(selectedEvent)}. Show your library card QR at the door.`);
    break;
  }
  // Ready for the next registration
  if (thisRunNumber === registerRunNumber) registerForEventsFlow();
}

/* =====================================================================
   Flowchart 6.2 Student — View Event Details
   Retrieve data from Events & Registrations Database → Display Events List Records → Searched Event Found?
     Yes → Display Event → End
     No  → End
   ===================================================================== */
const eventSearchForm = document.getElementById('event-search-form');
const eventSearchWaiter = createFormSubmissionWaiter(eventSearchForm);
const searchedEventContainer = document.getElementById('searched-event-container');
let detailsRunNumber = 0;

async function viewEventDetailsFlow() {
  detailsRunNumber += 1;
  const thisRunNumber = detailsRunNumber;

  // Retrieve data from Events & Registrations Database
  const [allEvents, registeredCountByEventId, myRegistrationByEventId] = await Promise.all([
    retrieveAllEvents(), retrieveRegistrationCounts(), isStaffUser ? new Map() : retrieveMyRegistrations(userProfile.id),
  ]);
  if (thisRunNumber !== detailsRunNumber) return;

  // Output: Display Events List Records
  document.getElementById('events-list-container').innerHTML = allEvents.length === 0
    ? renderEmptyState({ iconName: 'calendar', title: 'No events yet' })
    : `<table class="data-table is-responsive">
        <caption class="visually-hidden">All events</caption>
        <thead><tr><th>Event</th><th>When</th><th>Speaker</th><th>Seats</th><th>Status</th></tr></thead>
        <tbody>${allEvents.map((libraryEvent) => {
          const myRegistration = myRegistrationByEventId.get(libraryEvent.id);
          return `
          <tr>
            <td data-label="Event"><span class="table-primary-text">${escapeHtml(libraryEvent.event_title)}</span><br><small>${escapeHtml(libraryEvent.event_code || '')}</small></td>
            <td data-label="When">${formatEventWhen(libraryEvent)}</td>
            <td data-label="Speaker">${escapeHtml(libraryEvent.event_speaker || '—')}</td>
            <td data-label="Seats">${registeredCountByEventId.get(libraryEvent.id) || 0} / ${libraryEvent.event_capacity}</td>
            <td data-label="Status">${createStatusBadge(libraryEvent.event_status)}${myRegistration?.registration_status === 'registered' ? ' <span class="status-badge is-success">Registered</span>' : ''}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>`;
  refreshIcons();

  // Input: search text
  const searchValues = await eventSearchWaiter.nextSubmission();
  if (searchValues === null || thisRunNumber !== detailsRunNumber) return;

  // Decision: Searched Event Found?
  const foundEvents = findSearchedEvents(allEvents, searchValues.search_text);
  if (foundEvents.length > 0) {
    // Yes → Display Event
    searchedEventContainer.innerHTML = `<div class="grid grid-three-columns">${foundEvents.map((libraryEvent) => {
      const myRegistration = myRegistrationByEventId.get(libraryEvent.id);
      const statusHtml = myRegistration?.registration_status === 'registered' ? '<span class="status-badge is-success">You\'re registered</span>' : '';
      return renderEventCard(libraryEvent, registeredCountByEventId.get(libraryEvent.id) || 0, statusHtml);
    }).join('')}</div>`;
  } else {
    // No → End (nothing to display)
    searchedEventContainer.innerHTML = renderEmptyState({ iconName: 'search-x', title: 'No event found' });
  }
  refreshIcons();
  // Ready for the next search
  if (thisRunNumber === detailsRunNumber) viewEventDetailsFlow();
}

/* =====================================================================
   Flowchart 6.4 Student — Cancel Registrations
   Select Cancel Registrations → Select Registered Events → Write reason of Cancellation → Confirm Cancel?
     No  → End
     Yes → Cancel Selected Registrations → Display Registrations Cancelled → End
   ===================================================================== */
const cancelRegistrationsForm = document.getElementById('cancel-registrations-form');
const cancelRegistrationsWaiter = createFormSubmissionWaiter(cancelRegistrationsForm);
let cancelRunNumber = 0;

async function cancelRegistrationsFlow() {
  cancelRunNumber += 1;
  const thisRunNumber = cancelRunNumber;
  cancelRegistrationsWaiter.cancelPendingSubmission();

  // Select Registered Events (events that have not started)
  const registeredEventsList = document.getElementById('registered-events-list');
  const cancellableRegistrations = await retrieveCancellableRegistrations(userProfile.id);
  if (thisRunNumber !== cancelRunNumber) return;
  document.getElementById('cancel-registrations-button').disabled = cancellableRegistrations.length === 0;
  registeredEventsList.innerHTML = cancellableRegistrations.length === 0
    ? '<p class="text-muted">You have no upcoming event registrations.</p>'
    : cancellableRegistrations.map((registration) => `
      <label class="cluster card card-subtle" style="gap:0.75rem;flex-wrap:nowrap;cursor:pointer">
        <input type="checkbox" name="event_ids" value="${registration.event_id}">
        <span><strong>${escapeHtml(registration.events.event_title)}</strong> <small class="text-muted">${escapeHtml(registration.events.event_code || '')}</small><br>
          <small>${formatEventWhen(registration.events)} · ${escapeHtml(registration.events.event_venue || 'Library')}</small></span>
      </label>`).join('');

  while (true) {
    // Input: Select Registered Events + Write reason of Cancellation
    const formValues = await cancelRegistrationsWaiter.nextSubmission();
    if (formValues === null || thisRunNumber !== cancelRunNumber) return;
    const selectedEventIds = [...cancelRegistrationsForm.querySelectorAll('input[name="event_ids"]:checked')].map((checkbox) => checkbox.value);
    const inputErrors = {
      event_ids: selectedEventIds.length === 0 ? 'Select at least one registered event.' : '',
      cancellation_reason: validateCancellationReason(formValues.cancellation_reason),
    };
    showFieldErrors(cancelRegistrationsForm, inputErrors);
    if (inputErrors.event_ids || inputErrors.cancellation_reason) continue;

    // Decision: Confirm Cancel?
    const isCancelConfirmed = await confirmAction({
      title: 'Confirm cancel?',
      message: `Cancel ${selectedEventIds.length} registration(s)? Your seat(s) will be released for other students.`,
      confirmLabel: 'Yes, cancel', isDanger: true,
    });
    if (!isCancelConfirmed) break; // No → End

    const cancelButton = document.getElementById('cancel-registrations-button');
    setButtonLoading(cancelButton, true, 'Cancelling…');
    try {
      // Yes → Cancel Selected Registrations
      const cancelledCount = await cancelSelectedRegistrations(selectedEventIds, formValues.cancellation_reason);
      // Output: Display Registrations Cancelled → End
      showToast(`Registrations cancelled: ${cancelledCount}.`, 'information');
      cancelRegistrationsForm.reset();
    } catch (cancelError) {
      showToast(getErrorMessage(cancelError), 'error');
    }
    setButtonLoading(cancelButton, false);
    break;
  }
  // Ready for the next cancellation
  if (thisRunNumber === cancelRunNumber) cancelRegistrationsFlow();
}

/* =====================================================================
   Flowchart 6.3 Student — Event Feedback
   Select Event Feedback → Select Registered or Participated Events → Write Feedbacks → All Details Valid?
     No  → Display Validation Error → back to Write Feedbacks
     Yes → Send Feedback to Staff → Display Feedback Sent → End
   ===================================================================== */
const feedbackForm = document.getElementById('event-feedback-form');
const feedbackFormWaiter = createFormSubmissionWaiter(feedbackForm);
const feedbackMessage = document.getElementById('feedback-message');
let feedbackRunNumber = 0;

async function eventFeedbackFlow() {
  feedbackRunNumber += 1;
  const thisRunNumber = feedbackRunNumber;
  feedbackFormWaiter.cancelPendingSubmission();

  // Select Registered or Participated Events (events that have ended)
  const feedbackEvents = await retrieveFeedbackEvents(userProfile.id);
  if (thisRunNumber !== feedbackRunNumber) return;
  const feedbackEventSelect = document.getElementById('feedback-event-select');
  const chosenEventId = feedbackEventSelect.value;
  feedbackEventSelect.innerHTML = feedbackEvents.length === 0
    ? '<option value="">No finished events yet</option>'
    : '<option value="">Choose an event…</option>' + feedbackEvents.map((libraryEvent) =>
      `<option value="${libraryEvent.id}">${escapeHtml(libraryEvent.event_title)} · ${formatDate(libraryEvent.event_start)}${libraryEvent.hasAttended ? ' · attended' : ''}${libraryEvent.myFeedback ? ' · feedback sent' : ''}</option>`).join('');
  feedbackEventSelect.value = chosenEventId;
  document.getElementById('send-feedback-button').disabled = feedbackEvents.length === 0;

  // The "No" arrow of "All Details Valid?" returns to this loop
  while (true) {
    // Input: Write Feedbacks
    const feedbackDetails = await feedbackFormWaiter.nextSubmission();
    if (feedbackDetails === null || thisRunNumber !== feedbackRunNumber) return;

    // Decision: All Details Valid?
    const validationErrors = validateFeedback(feedbackDetails);
    showFieldErrors(feedbackForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Write Feedbacks
      feedbackMessage.innerHTML = `<div class="notice is-danger">${icon('circle-alert')}<p>Please fix the highlighted details.</p></div>`;
      refreshIcons();
      continue;
    }

    const sendButton = document.getElementById('send-feedback-button');
    setButtonLoading(sendButton, true, 'Sending…');
    try {
      // Yes → Send Feedback to Staff
      await sendFeedbackToStaff(feedbackDetails);
    } catch (sendError) {
      setButtonLoading(sendButton, false);
      feedbackMessage.innerHTML = `<div class="notice is-danger">${icon('circle-alert')}<p>${escapeHtml(getErrorMessage(sendError))}</p></div>`;
      refreshIcons();
      continue;
    }

    // Output: Display Feedback Sent → End
    setButtonLoading(sendButton, false);
    const sentEvent = feedbackEvents.find((libraryEvent) => libraryEvent.id === feedbackDetails.event_id);
    feedbackMessage.innerHTML = `<div class="notice is-success">${icon('circle-check')}<p>Feedback sent to the library staff for "${escapeHtml(sentEvent.event_title)}". Thank you!</p></div>`;
    refreshIcons();
    feedbackForm.reset();
    break;
  }
  if (thisRunNumber === feedbackRunNumber) eventFeedbackFlow();
}

/* ================= Start ================= */
viewEventDetailsFlow();
if (!isStaffUser) {
  registerForEventsFlow();
  cancelRegistrationsFlow();
  eventFeedbackFlow();
}

// Real-time: reload the lists when events or the student's registrations / feedback change
subscribeToTableChanges({
  channelName: 'events',
  tableNames: ['events', 'event_registrations', 'event_feedback'],
  onChange: () => {
    viewEventDetailsFlow();
    if (!isStaffUser) { registerForEventsFlow(); cancelRegistrationsFlow(); }
  },
  fallbackIntervalMilliseconds: 60000,
});

// History tab (Module 6): events attended or missed, and cancelled registrations
startHistoryTab({ loadHistoryItems: () => loadEventHistory({ userId: userProfile.id }), realtimeTables: ['event_registrations', 'events'] });

/**
 * MODULE 6 (Staff) — Event Management
 *   6.1 Staff  Host Events & Workshops
 *   6.2 Staff  View Event Details (events list & registrations records)
 *   6.3 Staff  Edit Event Details
 *   6.4 Staff  Cancel Events
 * Also kept from the DFD: check-in by Student ID / QR scan and the attendee CSV download.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { openCameraScannerModal, retrieveLinkedUserAccount } from '../../core/qr-code-helpers.js';
import {
  EVENT_CATEGORY_LABELS, cancelSelectedEvent, createNewEvent, findSearchedEvents, retrieveAllEvents, retrieveEventRegistrationRecords,
  retrieveRegistrationCounts, updateEventDetails, validateCancellationReason, validateEventDetails,
} from '../../modules/module-6-events-and-workshops.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, formatDate, formatDateTime, formatTime, getErrorMessage,
  getLibraryTodayDateString, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, showToast,
  toLibraryDateTimeInputValue, setupTabs,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadEventHistory } from '../../core/history-sources.js';

// Start → Staff Opens Events & Workshops
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'event-management', pageTitle: 'Event Management' });
const eventsContainer = document.getElementById('staff-events-container');
let allEvents = [];
let registeredCountByEventId = new Map();

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function showModalMessage(modalElement, message) {
  modalElement.querySelector('.modal-message').innerHTML = message
    ? `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

function formatEventWhen(libraryEvent) {
  return `${formatDate(libraryEvent.event_start)}, ${formatTime(libraryEvent.event_start)}–${formatTime(libraryEvent.event_end)}`;
}

/** "Display Event & Registrations Records" — event details, registrations table and feedback for one event. */
function renderEventAndRegistrationsRecords(libraryEvent, { registrations, feedbackRows }) {
  const registeredRows = registrations.filter((registration) => registration.registration_status === 'registered');
  const cancelledRows = registrations.filter((registration) => registration.registration_status === 'cancelled');
  let averageRating = '—';
  if (feedbackRows.length > 0) {
    let ratingTotal = 0;
    for (const feedback of feedbackRows) ratingTotal += feedback.feedback_rating;
    averageRating = `${(ratingTotal / feedbackRows.length).toFixed(1)}★`;
  }
  return `
    <div class="cluster" style="gap:0.4rem;margin-bottom:0.25rem">
      <span class="chip">${escapeHtml(libraryEvent.event_code || '—')}</span>
      <span class="chip">${escapeHtml(EVENT_CATEGORY_LABELS[libraryEvent.event_category] || libraryEvent.event_category)}</span>
      ${createStatusBadge(libraryEvent.event_status)}
    </div>
    <h3 style="margin:0.25rem 0">${escapeHtml(libraryEvent.event_title)}</h3>
    <p class="text-muted" style="margin:0">${formatEventWhen(libraryEvent)} · ${escapeHtml(libraryEvent.event_venue || 'Library')} · Speaker: ${escapeHtml(libraryEvent.event_speaker || '—')}</p>
    <p>${escapeHtml(libraryEvent.event_description || '')}</p>
    ${libraryEvent.cancellation_reason ? `<div class="notice is-warning" style="margin-bottom:1rem">${icon('calendar-x')}<p>Cancelled: ${escapeHtml(libraryEvent.cancellation_reason)}</p></div>` : ''}
    <div class="grid grid-three-columns" style="margin-bottom:1rem">
      <div class="card card-subtle"><span class="statistic-value">${registeredRows.length}/${libraryEvent.event_capacity}</span><br><span class="statistic-label">Registered</span></div>
      <div class="card card-subtle"><span class="statistic-value">${registeredRows.filter((registration) => registration.has_attended).length}</span><br><span class="statistic-label">Checked in</span></div>
      <div class="card card-subtle"><span class="statistic-value">${averageRating}</span><br><span class="statistic-label">${feedbackRows.length} feedback</span></div>
    </div>
    ${registrations.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Registrations</caption>
      <thead><tr><th>Name</th><th>ID</th><th>Registered</th><th>Status</th><th>Attended</th></tr></thead>
      <tbody>${[...registeredRows, ...cancelledRows].map((registration) => `
        <tr>
          <td data-label="Name" class="table-primary-text">${escapeHtml(registration.profiles.full_name)}</td>
          <td data-label="ID">${escapeHtml(registration.profiles.library_identifier)}</td>
          <td data-label="Registered">${formatDateTime(registration.registered_at)}</td>
          <td data-label="Status">${createStatusBadge(registration.registration_status)}${registration.cancellation_reason ? `<br><small>${escapeHtml(registration.cancellation_reason)}</small>` : ''}</td>
          <td data-label="Attended">${registration.has_attended ? 'Yes' : 'No'}</td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'users-round', title: 'No registrations yet' })}
    <h4 style="margin-top:1.25rem">Feedback</h4>
    ${feedbackRows.length ? `<ul class="item-list">${feedbackRows.map((feedback) => `
      <li class="item-list-row" style="align-items:flex-start">
        <span class="item-list-icon">${icon('message-square')}</span>
        <div class="item-list-content"><p class="item-list-title">${'★'.repeat(feedback.feedback_rating)}${'☆'.repeat(5 - feedback.feedback_rating)} · ${escapeHtml(feedback.profiles.full_name)}</p>
        <p class="item-list-meta">${escapeHtml(feedback.feedback_comment || 'No comment')}</p></div>
      </li>`).join('')}</ul>` : '<p class="text-muted">No feedback yet. Students can send feedback after the event ends.</p>'}`;
}

/* =====================================================================
   Flowchart 6.2 Staff — View Event Details
   Retrieve data from Events & Registrations Database → Display Events List & Registrations Records → Searched Event Found?
     Yes → Display Event & Registrations Records → End
     No  → End
   ===================================================================== */
const staffSearchForm = document.getElementById('staff-event-search-form');
const staffSearchWaiter = createFormSubmissionWaiter(staffSearchForm);
const staffSearchedEventContainer = document.getElementById('staff-searched-event-container');
let detailsRunNumber = 0;

function displayEventsList() {
  const timeFilter = document.getElementById('event-time-filter').value;
  const now = new Date();
  const shownEvents = [];
  for (const libraryEvent of allEvents) {
    const hasEnded = new Date(libraryEvent.event_end) < now;
    if (timeFilter === 'upcoming' && hasEnded) continue;
    if (timeFilter === 'past' && !hasEnded) continue;
    shownEvents.push(libraryEvent);
  }
  if (timeFilter === 'upcoming') shownEvents.reverse(); // soonest first

  eventsContainer.innerHTML = shownEvents.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Events</caption>
      <thead><tr><th>Event</th><th>When</th><th>Speaker</th><th>Registered</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${shownEvents.map((libraryEvent) => `
        <tr>
          <td data-label="Event"><span class="table-primary-text">${escapeHtml(libraryEvent.event_title)}</span><br><small>${escapeHtml(libraryEvent.event_code || '')} · ${escapeHtml(libraryEvent.event_venue || 'Library')}</small></td>
          <td data-label="When">${formatEventWhen(libraryEvent)}</td>
          <td data-label="Speaker">${escapeHtml(libraryEvent.event_speaker || '—')}</td>
          <td data-label="Registered">${registeredCountByEventId.get(libraryEvent.id) || 0} / ${libraryEvent.event_capacity}</td>
          <td data-label="Status">${createStatusBadge(libraryEvent.event_status)}</td>
          <td class="table-actions">
            <button class="button button-primary button-small" data-open-records="${libraryEvent.id}">${icon('users-round')} Records</button>
            ${libraryEvent.event_status === 'scheduled' ? `
              <button class="button button-secondary button-small" data-edit-event="${libraryEvent.id}">${icon('pencil')} Edit</button>
              <button class="button button-ghost button-small" data-cancel-event="${libraryEvent.id}">${icon('calendar-x')} Cancel</button>` : ''}
          </td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'calendar', title: 'No events in this view' });
  refreshIcons();
}

async function viewEventDetailsFlow() {
  detailsRunNumber += 1;
  const thisRunNumber = detailsRunNumber;
  if (!allEvents.length) eventsContainer.innerHTML = renderLoadingState();

  // Retrieve data from Events & Registrations Database
  try {
    [allEvents, registeredCountByEventId] = await Promise.all([retrieveAllEvents(), retrieveRegistrationCounts()]);
  } catch (loadError) {
    eventsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load events', message: getErrorMessage(loadError) });
    return refreshIcons();
  }
  if (thisRunNumber !== detailsRunNumber) return;

  // Output: Display Events List & Registrations Records
  displayEventsList();

  // Input: search text
  const searchValues = await staffSearchWaiter.nextSubmission();
  if (searchValues === null || thisRunNumber !== detailsRunNumber) return;

  // Decision: Searched Event Found?
  const foundEvents = findSearchedEvents(allEvents, searchValues.search_text);
  if (foundEvents.length > 0) {
    // Yes → Display Event & Registrations Records
    staffSearchedEventContainer.innerHTML = renderLoadingState();
    let recordsHtml = '';
    for (const foundEvent of foundEvents) {
      const eventRecords = await retrieveEventRegistrationRecords(foundEvent.id);
      recordsHtml += `<section class="card card-subtle" style="margin-bottom:1rem">${renderEventAndRegistrationsRecords(foundEvent, eventRecords)}</section>`;
    }
    staffSearchedEventContainer.innerHTML = recordsHtml;
  } else {
    // No → End (nothing to display)
    staffSearchedEventContainer.innerHTML = renderEmptyState({ iconName: 'search-x', title: 'No event found' });
  }
  refreshIcons();
  if (thisRunNumber === detailsRunNumber) viewEventDetailsFlow();
}
document.getElementById('event-time-filter').addEventListener('change', displayEventsList);

// Select Event (Records / Edit / Cancel buttons on each row)
eventsContainer.addEventListener('click', (event) => {
  const actionButton = event.target.closest('button');
  if (!actionButton) return;
  const findEvent = (eventId) => allEvents.find((libraryEvent) => libraryEvent.id === eventId);
  if (actionButton.dataset.openRecords) openRegistrationsRecordsModal(findEvent(actionButton.dataset.openRecords));
  if (actionButton.dataset.editEvent) editEventDetailsFlow(findEvent(actionButton.dataset.editEvent));
  if (actionButton.dataset.cancelEvent) cancelEventFlow(findEvent(actionButton.dataset.cancelEvent));
});

/* ================= Event form (shared by 6.1 Host and 6.3 Edit) ================= */
function renderEventFormHtml(libraryEvent) {
  const fieldValue = (fieldName) => escapeHtml(libraryEvent?.[fieldName] ?? '');
  const startValue = libraryEvent ? toLibraryDateTimeInputValue(libraryEvent.event_start) : `${getLibraryTodayDateString(7)}T14:00`;
  const endValue = libraryEvent ? toLibraryDateTimeInputValue(libraryEvent.event_end) : `${getLibraryTodayDateString(7)}T16:00`;
  return `
    <div class="modal-message" aria-live="assertive"></div>
    <form id="event-details-form" class="form-grid has-two-columns" novalidate>
      <div class="form-field spans-full"><label class="form-label" for="event-title-input">Event title</label>
        <input class="form-input" id="event-title-input" name="event_title" maxlength="120" value="${fieldValue('event_title')}">
        <span class="form-error" data-error-for="event_title" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-speaker-input">Speaker</label>
        <input class="form-input" id="event-speaker-input" name="event_speaker" maxlength="120" value="${fieldValue('event_speaker')}" placeholder="e.g. Dr. Lee, Faculty of Computing">
        <span class="form-error" data-error-for="event_speaker" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-capacity-input">Capacity</label>
        <input class="form-input" type="number" min="1" max="1000" id="event-capacity-input" name="event_capacity" value="${libraryEvent ? libraryEvent.event_capacity : 30}">
        <span class="form-error" data-error-for="event_capacity" hidden></span></div>
      <div class="form-field spans-full"><label class="form-label" for="event-description-input">Description</label>
        <textarea class="form-textarea" id="event-description-input" name="event_description" maxlength="2000">${fieldValue('event_description')}</textarea>
        <span class="form-error" data-error-for="event_description" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-date-input">Date</label>
        <input class="form-input" type="date" id="event-date-input" name="event_date" value="${startValue.slice(0, 10)}">
        <span class="form-error" data-error-for="event_date" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-start-time-input">Time (start – end)</label>
        <div class="cluster" style="flex-wrap:nowrap;gap:0.5rem">
          <input class="form-input" type="time" id="event-start-time-input" name="start_time" value="${startValue.slice(11, 16)}" aria-label="Start time">
          <input class="form-input" type="time" id="event-end-time-input" name="end_time" value="${endValue.slice(11, 16)}" aria-label="End time">
        </div>
        <span class="form-error" data-error-for="start_time" hidden></span></div>
      <div class="form-field"><label class="form-label" for="event-category-select">Category</label>
        <select class="form-select" id="event-category-select" name="event_category">
          ${Object.entries(EVENT_CATEGORY_LABELS).map(([eventCategory, label]) => `<option value="${eventCategory}" ${(libraryEvent?.event_category || 'workshop') === eventCategory ? 'selected' : ''}>${label}</option>`).join('')}
        </select></div>
      <div class="form-field"><label class="form-label" for="event-venue-input">Venue</label>
        <input class="form-input" id="event-venue-input" name="event_venue" maxlength="80" value="${fieldValue('event_venue')}" placeholder="Event Hall"></div>
    </form>`;
}

/* =====================================================================
   Flowchart 6.1 Staff — Host Events & Workshops
   Enter new Event Title, Speaker, Description, Capacity, Date & Time → All Details Valid?
     No  → Display Validation Error → back to Enter details
     Yes → Create New Event → Update New Event ID → Update New Event to Event & Registrations Database
           → Display New Event Created → End
   ===================================================================== */
async function hostEventFlow() {
  const { modalElement, closeModal } = openModal({
    title: 'Host a new event',
    isWide: true,
    bodyHtml: renderEventFormHtml(null),
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="event-details-form" id="create-event-button">Create event</button>',
    onClose: () => eventFormWaiter.cancel(),
  });
  const eventForm = modalElement.querySelector('#event-details-form');
  const eventFormWaiter = createFormSubmissionWaiter(eventForm);

  // The "No" arrow of "All Details Valid?" returns to this loop
  while (true) {
    // Input: Enter new Event Title, Speaker, Description, Capacity, Date & Time
    const eventDetails = await eventFormWaiter.nextSubmission();
    if (eventDetails === null) return;

    // Decision: All Details Valid?
    const validationErrors = validateEventDetails(eventDetails);
    showFieldErrors(eventForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Enter details
      showModalMessage(modalElement, 'Please fix the highlighted details.');
      continue;
    }

    const createButton = modalElement.querySelector('#create-event-button');
    setButtonLoading(createButton, true, 'Creating…');
    try {
      // Yes → Create New Event → Update New Event ID → Update New Event to Event & Registrations Database
      const newEvent = await createNewEvent(eventDetails);
      // Output: Display New Event Created → End
      closeModal();
      showToast(`New event created: ${eventDetails.event_title} (ID ${newEvent.event_code}). Students can register now.`);
      viewEventDetailsFlow();
      return;
    } catch (createError) {
      setButtonLoading(createButton, false);
      showModalMessage(modalElement, getErrorMessage(createError));
    }
  }
}
document.getElementById('host-event-button').addEventListener('click', hostEventFlow);

/* =====================================================================
   Flowchart 6.3 Staff — Edit Event Details
   Select Event → Edit Details → All Details Valid?
     No  → Display Validation Error → back to Edit Details
     Yes → Confirm Changes?  No → End
           Yes → Update Event Details → Display Change Success → End
   ===================================================================== */
async function editEventDetailsFlow(libraryEvent) {
  const registeredCount = registeredCountByEventId.get(libraryEvent.id) || 0;
  const { modalElement, closeModal } = openModal({
    title: `Edit ${libraryEvent.event_code || 'event'}`,
    isWide: true,
    bodyHtml: renderEventFormHtml(libraryEvent),
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="event-details-form" id="save-event-button">Save changes</button>',
    onClose: () => eventFormWaiter.cancel(),
  });
  const eventForm = modalElement.querySelector('#event-details-form');
  const eventFormWaiter = createFormSubmissionWaiter(eventForm);

  // The "No" arrow of "All Details Valid?" returns to this loop
  while (true) {
    // Input: Edit Details
    const eventDetails = await eventFormWaiter.nextSubmission();
    if (eventDetails === null) return;

    // Decision: All Details Valid?
    const validationErrors = validateEventDetails(eventDetails, libraryEvent, registeredCount);
    showFieldErrors(eventForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Edit Details
      showModalMessage(modalElement, 'Please fix the highlighted details.');
      continue;
    }

    // Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Save the changes to "${eventDetails.event_title}"? ${registeredCount} registered student(s) will see the new details.`,
      confirmLabel: 'Yes, save',
    });
    if (!isChangeConfirmed) {
      closeModal();
      return; // No → End
    }

    const saveButton = modalElement.querySelector('#save-event-button');
    setButtonLoading(saveButton, true, 'Saving…');
    try {
      // Yes → Update Event Details
      await updateEventDetails(libraryEvent.id, eventDetails);
      // Output: Display Change Success → End
      closeModal();
      showToast(`Changes saved for ${eventDetails.event_title}.`);
      viewEventDetailsFlow();
      return;
    } catch (updateError) {
      setButtonLoading(saveButton, false);
      showModalMessage(modalElement, getErrorMessage(updateError));
    }
  }
}

/* =====================================================================
   Flowchart 6.4 Staff — Cancel Events
   Select an Event → Write reason of Cancellation → Confirm Cancel?
     No  → End
     Yes → Delete Selected Event → Display Event Cancelled → End
   ===================================================================== */
async function cancelEventFlow(libraryEvent) {
  const registeredCount = registeredCountByEventId.get(libraryEvent.id) || 0;
  const { modalElement, closeModal } = openModal({
    title: 'Cancel event',
    bodyHtml: `
      <p><strong>${escapeHtml(libraryEvent.event_title)}</strong> (${escapeHtml(libraryEvent.event_code || '')})<br>${formatEventWhen(libraryEvent)} · ${registeredCount} registered</p>
      <form id="cancel-event-form" class="form-field" novalidate>
        <label class="form-label" for="event-cancel-reason">Reason for cancelling (shown to students)</label>
        <textarea class="form-textarea" id="event-cancel-reason" name="cancellation_reason" maxlength="300" placeholder="e.g. The speaker is unwell"></textarea>
        <span class="form-error" data-error-for="cancellation_reason" hidden></span>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-danger" type="submit" form="cancel-event-form">Cancel event</button>',
    onClose: () => reasonFormWaiter.cancel(),
  });
  const reasonForm = modalElement.querySelector('#cancel-event-form');
  const reasonFormWaiter = createFormSubmissionWaiter(reasonForm);

  while (true) {
    // Input: Write reason of Cancellation
    const reasonValues = await reasonFormWaiter.nextSubmission();
    if (reasonValues === null) return;
    const reasonError = validateCancellationReason(reasonValues.cancellation_reason, 5);
    showFieldErrors(reasonForm, { cancellation_reason: reasonError });
    if (reasonError) continue;

    // Decision: Confirm Cancel?
    const isCancelConfirmed = await confirmAction({
      title: 'Confirm cancel?',
      message: `Cancel "${libraryEvent.event_title}"? The ${registeredCount} registered student(s) will see it as cancelled with your reason.`,
      confirmLabel: 'Yes, cancel event', isDanger: true,
    });
    if (!isCancelConfirmed) {
      closeModal();
      return; // No → End
    }

    try {
      // Yes → Delete Selected Event (taken off the schedule, kept as cancelled)
      await cancelSelectedEvent(libraryEvent.id, reasonValues.cancellation_reason);
    } catch (cancelError) {
      showFieldErrors(reasonForm, { cancellation_reason: getErrorMessage(cancelError) });
      continue;
    }
    // Output: Display Event Cancelled → End
    closeModal();
    showToast(`Event cancelled: ${libraryEvent.event_title}.`, 'information');
    viewEventDetailsFlow();
    return;
  }
}

/* ================= Registrations records + check-in (kept from the DFD) ================= */
async function openRegistrationsRecordsModal(libraryEvent) {
  const { modalElement } = openModal({ title: libraryEvent.event_title, isWide: true, bodyHtml: renderLoadingState() });
  const modalBody = modalElement.querySelector('.modal-body');
  let shownRegistrations = [];

  async function renderRecords() {
    const eventRecords = await retrieveEventRegistrationRecords(libraryEvent.id);
    shownRegistrations = eventRecords.registrations.filter((registration) => registration.registration_status === 'registered');
    const canCheckIn = libraryEvent.event_status === 'scheduled';
    modalBody.innerHTML = `
      ${canCheckIn ? `
      <form id="attendance-form" class="input-with-button" style="margin-bottom:1rem">
        <label for="attendance-identifier-input" class="visually-hidden">Student ID for check-in</label>
        <input class="form-input" id="attendance-identifier-input" placeholder="Check in by Student ID" autocapitalize="characters">
        <button class="button button-secondary" type="submit">Check in</button>
        <button class="button button-primary" type="button" id="scan-attendance-button">${icon('scan-line')} Scan QR</button>
      </form>` : ''}
      ${renderEventAndRegistrationsRecords(libraryEvent, eventRecords)}
      ${shownRegistrations.length ? `<div class="cluster" style="margin-top:0.75rem"><button class="button button-ghost button-small" id="export-attendees-button">${icon('download')} Download attendee list (CSV)</button></div>` : ''}`;
    refreshIcons();
  }

  async function checkInAttendee(scannedText) {
    // Scanned card code or typed ID → the linked account's Student ID
    const linkedProfile = await retrieveLinkedUserAccount(scannedText).catch(() => null);
    if (!linkedProfile) return showToast('No account found for that card or ID.', 'error');
    const { data: attendeeName, error } = await supabaseClient.rpc('mark_event_attendance', { p_event_id: libraryEvent.id, p_library_identifier: linkedProfile.library_identifier });
    if (error) return showToast(getErrorMessage(error), 'error');
    showToast(`${attendeeName} checked in.`);
    await renderRecords();
  }

  modalBody.addEventListener('submit', (event) => {
    if (event.target.id !== 'attendance-form') return;
    event.preventDefault();
    const typedIdentifier = modalBody.querySelector('#attendance-identifier-input').value.trim();
    if (typedIdentifier) checkInAttendee(typedIdentifier);
  });
  modalBody.addEventListener('click', (event) => {
    if (event.target.closest('#scan-attendance-button')) openCameraScannerModal({ title: 'Scan library card to check in', onResult: checkInAttendee });
    if (event.target.closest('#export-attendees-button')) {
      const csvRows = [['Name', 'Student ID', 'Email', 'Registered at', 'Attended']];
      for (const registration of shownRegistrations) {
        csvRows.push([registration.profiles.full_name, registration.profiles.library_identifier, registration.profiles.email, registration.registered_at, registration.has_attended ? 'Yes' : 'No']);
      }
      const csvText = csvRows.map((csvRow) => csvRow.map((cellValue) => `"${String(cellValue).replaceAll('"', '""')}"`).join(',')).join('\n');
      const downloadLink = document.createElement('a');
      downloadLink.href = URL.createObjectURL(new Blob([csvText], { type: 'text/csv' }));
      downloadLink.download = `${(libraryEvent.event_code || libraryEvent.event_title).replace(/[^\w]+/g, '-')}-attendees.csv`;
      downloadLink.click();
    }
  });
  await renderRecords();
}

/* ================= Start ================= */
viewEventDetailsFlow();
const urlParameters = new URLSearchParams(window.location.search);
if (urlParameters.get('add')) hostEventFlow();
if (urlParameters.get('event')) {
  const { data: linkedEvent } = await supabaseClient.from('events').select('*').eq('id', urlParameters.get('event')).maybeSingle();
  if (linkedEvent) openRegistrationsRecordsModal(linkedEvent);
}

// Real-time: reload the list when events or registrations change
subscribeToTableChanges({ channelName: 'event-management', tableNames: ['events', 'event_registrations', 'event_feedback'], onChange: viewEventDetailsFlow });

// History tab (Module 6): held / cancelled events and every registration outcome
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadEventHistory({ isStaff: true }), realtimeTables: ['events', 'event_registrations'], showPerson: true });

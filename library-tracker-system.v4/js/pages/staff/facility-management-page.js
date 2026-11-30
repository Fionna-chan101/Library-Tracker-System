/**
 * MODULE 5 (Staff) — Facility Management
 *   5.1 Staff  Add New Facilities & Study Room
 *   5.3 Staff  Maintenance Notice for Students
 *   5.4 Staff  Delete Room Bookings
 * 5.2 and 5.5 (availability and digital map) are on the shared Facility & Study Room Booking page.
 * Also kept: editing a room's status, bookable setting and map position (not in the flowcharts).
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FACILITY_TYPE_LABELS, MAINTENANCE_ISSUE_LABELS, MAP_LEVELS, MAXIMUM_BOOKING_DAYS_AHEAD, checkRoomNameAndLocation, createMaintenanceNotice,
  createNewRoom, deleteRoomBooking, getOpeningHours, retrieveBookingsForDate, retrieveFacilities, retrieveUpcomingMaintenancePeriods,
  validateReason, validateRoomDetails,
} from '../../modules/module-5-facilities-and-room-booking.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, fetchLibraryPolicies, formatDate, formatStatusLabel, formatTime,
  getErrorMessage, getFormValues, getLibraryTodayDateString, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState,
  setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadRoomBookingHistory } from '../../core/history-sources.js';

// Start → Staff Opens Facility & Study Room Booking
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'facility-management', pageTitle: 'Facility Management' });
const libraryPolicies = await fetchLibraryPolicies();
const { selectTab } = setupTabs(document.getElementById('facility-tabs'));
if (window.location.hash === '#maintenance') selectTab(document.getElementById('maintenance-tab'));
if (window.location.hash === '#rooms') selectTab(document.getElementById('rooms-tab'));

let allFacilities = [];
let loadedBookings = [];

function formatHour(hour) {
  return `${String(hour).padStart(2, '0')}:00`;
}

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function showMessage(containerElement, message, variant = 'is-danger') {
  containerElement.innerHTML = message
    ? `<div class="notice ${variant}" style="margin:0.75rem 0">${icon(variant === 'is-success' ? 'circle-check' : 'circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

/* ================= Rooms list (shared by the tabs) ================= */
async function loadFacilities() {
  allFacilities = await retrieveFacilities();
  document.getElementById('bookings-facility-filter').innerHTML = '<option value="">All rooms</option>'
    + allFacilities.filter((facility) => facility.is_bookable).map((facility) => `<option value="${facility.id}">${escapeHtml(facility.facility_name)}</option>`).join('');
  const maintenanceFacilitySelect = document.getElementById('maintenance-facility-select');
  const chosenFacilityId = maintenanceFacilitySelect.value;
  maintenanceFacilitySelect.innerHTML = '<option value="">Choose a facility…</option>'
    + allFacilities.map((facility) => `<option value="${facility.id}">${escapeHtml(facility.facility_name)} · Level ${facility.floor_level}</option>`).join('');
  maintenanceFacilitySelect.value = chosenFacilityId;
  renderFacilities();
}

function renderFacilities() {
  document.getElementById('rooms-container').innerHTML = allFacilities.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Library rooms and zones</caption>
      <thead><tr><th>Room</th><th>Type</th><th>Location</th><th>Capacity</th><th>Booking</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${allFacilities.map((facility) => `
        <tr>
          <td data-label="Room"><span class="table-primary-text">${escapeHtml(facility.facility_name)}</span> <span class="chip">${escapeHtml(facility.facility_code || '—')}</span><br><small>${escapeHtml(facility.amenities || '')}</small></td>
          <td data-label="Type">${escapeHtml(FACILITY_TYPE_LABELS[facility.facility_type])}</td>
          <td data-label="Location">Level ${facility.floor_level}${facility.facility_location ? ` · ${escapeHtml(facility.facility_location)}` : ''}</td>
          <td data-label="Capacity">${facility.capacity}</td>
          <td data-label="Booking">${facility.is_bookable ? 'Bookable' : 'Walk-in'}</td>
          <td data-label="Status">${createStatusBadge(facility.facility_status)}</td>
          <td class="table-actions"><button class="button button-secondary button-small" data-edit-facility="${facility.id}">${icon('pencil')} Edit</button></td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'door-open', title: 'No rooms yet' });
  refreshIcons();
}

/* =====================================================================
   Flowchart 5.1 Staff — Add New Facilities & Study Room
   Enter new Room Name, Capacity, Equipment and Location → All Details Valid?
     No  → Display Validation Error → back to Enter details
     Yes → Check Facilities & Study Room Database → Is Room Name and Location new and unused?
       No  → Display Room Duplication Error → back to Enter details
       Yes → Create New Room → Update New Room Facility ID → Update New Room to Facility & Study Room Database
             → Display New Room Created → End
   ===================================================================== */
async function addNewRoomFlow() {
  const { modalElement, closeModal } = openModal({
    title: 'Add new facility & study room',
    isWide: true,
    bodyHtml: `
      <div class="modal-message" aria-live="assertive"></div>
      <form id="new-room-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field"><label class="form-label" for="room-name-input">Room name</label>
          <input class="form-input" id="room-name-input" name="facility_name" maxlength="80" placeholder="Study Room 8">
          <span class="form-error" data-error-for="facility_name" hidden></span></div>
        <div class="form-field"><label class="form-label" for="room-type-select">Room type</label>
          <select class="form-select" id="room-type-select" name="facility_type">
            ${Object.entries(FACILITY_TYPE_LABELS).map(([facilityType, label]) => `<option value="${facilityType}">${label}</option>`).join('')}
          </select><span class="form-error" data-error-for="facility_type" hidden></span></div>
        <div class="form-field"><label class="form-label" for="room-capacity-input">Capacity</label>
          <input class="form-input" id="room-capacity-input" name="capacity" type="number" min="1" max="200" value="4">
          <span class="form-error" data-error-for="capacity" hidden></span></div>
        <div class="form-field"><label class="form-label" for="room-level-select">Location: level</label>
          <select class="form-select" id="room-level-select" name="floor_level">${MAP_LEVELS.map((mapLevel) => `<option value="${mapLevel}">Level ${mapLevel}</option>`).join('')}</select>
          <span class="form-error" data-error-for="floor_level" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="room-location-input">Location on the level</label>
          <input class="form-input" id="room-location-input" name="facility_location" maxlength="80" placeholder="e.g. South-east corner, next to the lifts">
          <span class="form-error" data-error-for="facility_location" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="room-equipment-input">Equipment</label>
          <input class="form-input" id="room-equipment-input" name="amenities" maxlength="200" placeholder="Whiteboard, TV screen, Power sockets">
          <span class="form-error" data-error-for="amenities" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="new-room-form" id="create-room-button">Create room</button>',
    onClose: () => roomFormWaiter.cancel(),
  });
  const roomForm = modalElement.querySelector('#new-room-form');
  const roomFormWaiter = createFormSubmissionWaiter(roomForm);
  const modalMessage = modalElement.querySelector('.modal-message');

  // Both "No" arrows return to this loop
  while (true) {
    // Input: Enter new Room Name, Capacity, Equipment and Location
    const roomDetails = await roomFormWaiter.nextSubmission();
    if (roomDetails === null) return;

    // Decision: All Details Valid?
    const validationErrors = validateRoomDetails(roomDetails);
    showFieldErrors(roomForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Display Validation Error → back to Enter details
      showMessage(modalMessage, 'Please fix the highlighted details.');
      continue;
    }

    const createButton = modalElement.querySelector('#create-room-button');
    setButtonLoading(createButton, true, 'Checking…');
    try {
      // Yes → Check Facilities & Study Room Database
      const nameAndLocation = await checkRoomNameAndLocation(roomDetails);

      // Decision: Is Room Name and Location new and unused?
      if (nameAndLocation.isNameUsed || nameAndLocation.isLocationUsed) {
        // No → Display Room Duplication Error → back to Enter details
        setButtonLoading(createButton, false);
        const duplicationErrors = {};
        if (nameAndLocation.isNameUsed) duplicationErrors.facility_name = 'A room with this name already exists.';
        if (nameAndLocation.isLocationUsed) duplicationErrors.facility_location = `Level ${roomDetails.floor_level} already has a room at this location.`;
        showFieldErrors(roomForm, duplicationErrors);
        showMessage(modalMessage, 'Room duplication error: the room name or location is already used.');
        continue;
      }

      // Yes → Create New Room → Update New Room Facility ID → Update New Room to Facility & Study Room Database
      const newRoom = await createNewRoom(roomDetails);

      // Output: Display New Room Created → End
      closeModal();
      showToast(`New room created: ${roomDetails.facility_name} (ID ${newRoom.facility_code}). You can adjust its spot on the map with Edit.`);
      await loadFacilities();
      selectTab(document.getElementById('rooms-tab'));
      return;
    } catch (createError) {
      setButtonLoading(createButton, false);
      showMessage(modalMessage, getErrorMessage(createError));
    }
  }
}
document.getElementById('add-room-button').addEventListener('click', addNewRoomFlow);

/* ================= Edit a room (kept from earlier versions; not in the flowcharts) ================= */
function openEditRoomModal(facility) {
  const fieldValue = (fieldName) => escapeHtml(facility[fieldName] ?? '');
  const { modalElement, closeModal } = openModal({
    title: `Edit ${facility.facility_name}`,
    isWide: true,
    bodyHtml: `
      <form id="edit-room-form" class="form-grid has-two-columns">
        <div class="form-field"><label class="form-label" for="edit-room-capacity">Capacity</label><input class="form-input" id="edit-room-capacity" name="capacity" type="number" min="1" max="200" value="${fieldValue('capacity')}"></div>
        <div class="form-field"><label class="form-label" for="edit-room-status">Status</label>
          <select class="form-select" id="edit-room-status" name="facility_status">${['available', 'maintenance', 'closed'].map((facilityStatus) => `<option value="${facilityStatus}" ${facility.facility_status === facilityStatus ? 'selected' : ''}>${formatStatusLabel(facilityStatus)}</option>`).join('')}</select></div>
        <div class="form-field spans-full"><label class="form-label" for="edit-room-equipment">Equipment</label><input class="form-input" id="edit-room-equipment" name="amenities" value="${fieldValue('amenities')}"></div>
        <div class="form-field"><label class="form-label" for="edit-room-bookable">Online booking</label>
          <select class="form-select" id="edit-room-bookable" name="is_bookable"><option value="true" ${facility.is_bookable ? 'selected' : ''}>Bookable</option><option value="false" ${facility.is_bookable ? '' : 'selected'}>Walk-in only</option></select></div>
        <div class="form-field"><label class="form-label" for="edit-room-notice">Notice on the map</label><input class="form-input" id="edit-room-notice" name="maintenance_notice" value="${fieldValue('maintenance_notice')}" placeholder="Shown to students"></div>
        <fieldset class="spans-full form-field" style="border:1px solid var(--color-border);border-radius:8px;padding:0.75rem">
          <legend class="form-label">Position on the digital map (% of the map)</legend>
          <div class="form-grid has-two-columns">
            ${[['map_position_left', 'Left'], ['map_position_top', 'Top'], ['map_width', 'Width'], ['map_height', 'Height']].map(([fieldName, label]) => `
              <div class="form-field"><label class="form-label" for="edit-room-${fieldName}">${label}</label><input class="form-input" id="edit-room-${fieldName}" name="${fieldName}" type="number" min="0" max="100" step="0.5" value="${fieldValue(fieldName)}"></div>`).join('')}
          </div>
        </fieldset>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Cancel</button><button class="button button-primary" id="save-room-button">Save</button>',
  });
  modalElement.querySelector('#save-room-button').addEventListener('click', async (event) => {
    const formValues = getFormValues(modalElement.querySelector('#edit-room-form'));
    const capacity = Number(formValues.capacity);
    if (!Number.isInteger(capacity) || capacity < 1 || capacity > 200) return showToast('Capacity must be a whole number from 1 to 200.', 'error');
    setButtonLoading(event.currentTarget, true, 'Saving…');
    const { error } = await supabaseClient.from('facilities').update({
      capacity, facility_status: formValues.facility_status, amenities: formValues.amenities || null,
      is_bookable: formValues.is_bookable === 'true', maintenance_notice: formValues.maintenance_notice || null,
      map_position_left: Number(formValues.map_position_left), map_position_top: Number(formValues.map_position_top),
      map_width: Number(formValues.map_width), map_height: Number(formValues.map_height),
    }).eq('id', facility.id);
    if (error) { setButtonLoading(event.currentTarget, false); return showToast(getErrorMessage(error), 'error'); }
    closeModal();
    showToast('Room saved.');
    loadFacilities();
  });
}
document.getElementById('rooms-container').addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-facility]');
  if (editButton) openEditRoomModal(allFacilities.find((facility) => facility.id === editButton.dataset.editFacility));
});

/* ================= Room bookings list (Select Delete Room Bookings → Select a booking) ================= */
const bookingsDateInput = document.getElementById('bookings-date-input');
bookingsDateInput.value = getLibraryTodayDateString();

async function loadBookings() {
  const bookingsContainer = document.getElementById('bookings-container');
  bookingsContainer.innerHTML = renderLoadingState();
  try {
    loadedBookings = await retrieveBookingsForDate(bookingsDateInput.value,
      document.getElementById('bookings-facility-filter').value, document.getElementById('bookings-status-filter').value);
  } catch (loadError) {
    bookingsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load bookings', message: getErrorMessage(loadError) });
    return refreshIcons();
  }
  bookingsContainer.innerHTML = loadedBookings.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Room bookings</caption>
      <thead><tr><th>Time</th><th>Room</th><th>Booked by</th><th>Purpose</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${loadedBookings.map((booking) => `
        <tr>
          <td data-label="Time"><strong>${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</strong></td>
          <td data-label="Room">${escapeHtml(booking.facilities.facility_name)}</td>
          <td data-label="Booked by">${escapeHtml(booking.profiles.full_name)}<br><small>${escapeHtml(booking.profiles.library_identifier)}</small></td>
          <td data-label="Purpose">${escapeHtml(booking.booking_purpose || '—')}${booking.cancellation_reason ? `<br><small>Reason: ${escapeHtml(booking.cancellation_reason)}</small>` : ''}</td>
          <td data-label="Status">${createStatusBadge(booking.booking_status)}</td>
          <td class="table-actions">${booking.booking_status === 'confirmed'
            ? `<button class="button button-ghost button-small" data-delete-booking="${booking.id}">${icon('trash-2')} Delete</button>` : ''}</td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'calendar', title: 'No bookings for this day' });
  refreshIcons();
}

// Input: Select a booking
document.getElementById('bookings-container').addEventListener('click', (event) => {
  const deleteButton = event.target.closest('[data-delete-booking]');
  if (deleteButton) deleteRoomBookingFlow(loadedBookings.find((booking) => booking.id === deleteButton.dataset.deleteBooking));
});

/* =====================================================================
   Flowchart 5.4 Staff — Delete Room Bookings
   Select a booking → Write reason of deletion → Confirm Delete?
     No  → End
     Yes → Delete Selected Booking → Inform Students with Selected Booking → Display Booking Deleted → End
   ===================================================================== */
async function deleteRoomBookingFlow(booking) {
  const { modalElement, closeModal } = openModal({
    title: 'Delete room booking',
    bodyHtml: `
      <p><strong>${escapeHtml(booking.facilities.facility_name)}</strong> · ${formatDate(booking.booking_start)} ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}<br>
        Booked by ${escapeHtml(booking.profiles.full_name)} (${escapeHtml(booking.profiles.library_identifier)})</p>
      <form id="delete-booking-form" class="form-field" novalidate>
        <label class="form-label" for="delete-reason-input">Reason for deleting (the student will see this)</label>
        <textarea class="form-textarea" id="delete-reason-input" name="deletion_reason" maxlength="300" placeholder="e.g. The room is needed for an exam"></textarea>
        <span class="form-error" data-error-for="deletion_reason" hidden></span>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-danger" type="submit" form="delete-booking-form">Delete booking</button>',
    onClose: () => reasonFormWaiter.cancel(),
  });
  const reasonForm = modalElement.querySelector('#delete-booking-form');
  const reasonFormWaiter = createFormSubmissionWaiter(reasonForm);

  while (true) {
    // Input: Write reason of deletion
    const reasonValues = await reasonFormWaiter.nextSubmission();
    if (reasonValues === null) return;
    const reasonError = validateReason(reasonValues.deletion_reason);
    showFieldErrors(reasonForm, { deletion_reason: reasonError });
    if (reasonError) continue;

    // Decision: Confirm Delete?
    const isDeleteConfirmed = await confirmAction({
      title: 'Confirm delete?',
      message: `Delete ${booking.profiles.full_name}'s booking? They will be informed with your reason.`,
      confirmLabel: 'Yes, delete it', isDanger: true,
    });
    if (!isDeleteConfirmed) {
      closeModal();
      return; // No → End
    }

    try {
      // Yes → Delete Selected Booking → Inform Students with Selected Booking
      await deleteRoomBooking(booking.id, reasonValues.deletion_reason);
    } catch (deleteError) {
      showFieldErrors(reasonForm, { deletion_reason: getErrorMessage(deleteError) });
      continue;
    }
    // Output: Display Booking Deleted → End
    closeModal();
    showToast(`Booking deleted. ${booking.profiles.full_name} has been informed.`, 'information');
    loadBookings();
    return;
  }
}

/* =====================================================================
   Flowchart 5.3 Staff — Maintenance Notice for Students
   Select Facility, Date, Time and Issues → Issues = Others?  Yes → Write other Issues
   → Check Facilities & Study Room Database → Did selected period bump any bookings?  Yes → Auto Inform students with bumped bookings
   → Update Selected Period to Facility & Study Room Timeslots → Display Successfully Noticed → End
   ===================================================================== */
const maintenanceForm = document.getElementById('maintenance-notice-form');
const maintenanceIssueSelect = document.getElementById('maintenance-issue-select');
const maintenanceMessage = document.getElementById('maintenance-message');
const maintenanceFormWaiter = createFormSubmissionWaiter(maintenanceForm);

document.getElementById('maintenance-date-input').value = getLibraryTodayDateString();
document.getElementById('maintenance-date-input').min = getLibraryTodayDateString();
document.getElementById('maintenance-date-input').max = getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD + 60);
for (const hour of getOpeningHours(libraryPolicies)) {
  document.getElementById('maintenance-start-select').innerHTML += `<option value="${hour}">${formatHour(hour)}</option>`;
  document.getElementById('maintenance-end-select').innerHTML += `<option value="${hour + 1}">${formatHour(hour + 1)}</option>`;
}
document.getElementById('maintenance-end-select').value = String(libraryPolicies.library_closing_hour);
maintenanceIssueSelect.innerHTML = '<option value="">Choose an issue…</option>'
  + Object.entries(MAINTENANCE_ISSUE_LABELS).map(([issueKey, label]) => `<option value="${issueKey}">${label}</option>`).join('');

// Decision: Issues = Others? Yes → show the box to write the other issue
maintenanceIssueSelect.addEventListener('change', () => {
  document.getElementById('other-issue-field').hidden = maintenanceIssueSelect.value !== 'others';
});

async function maintenanceNoticeFlow() {
  while (true) {
    // Input: Select Facility, Date, Time and Issues
    const noticeDetails = await maintenanceFormWaiter.nextSubmission();
    if (noticeDetails === null) return;
    const inputErrors = {};
    if (!noticeDetails.facility_id) inputErrors.facility_id = 'Choose a facility.';
    if (!noticeDetails.maintenance_date) inputErrors.maintenance_date = 'Choose a date.';
    if (Number(noticeDetails.end_hour) <= Number(noticeDetails.start_hour)) inputErrors.end_hour = 'The end time must be after the start time.';
    if (!noticeDetails.maintenance_issue) inputErrors.maintenance_issue = 'Choose an issue.';

    // Decision: Issues = Others? Yes → Write other Issues
    if (noticeDetails.maintenance_issue === 'others' && (noticeDetails.other_issue_details || '').length < 5) {
      inputErrors.other_issue_details = 'Describe the other issue (at least 5 characters).';
    }
    showFieldErrors(maintenanceForm, inputErrors);
    if (Object.keys(inputErrors).length > 0) continue;

    const sendButton = document.getElementById('send-notice-button');
    setButtonLoading(sendButton, true, 'Posting…');
    let noticeResult;
    try {
      // Check Facilities & Study Room Database → bumped bookings → inform students → Update Selected Period to Timeslots
      noticeResult = await createMaintenanceNotice(noticeDetails);
    } catch (noticeError) {
      setButtonLoading(sendButton, false);
      showMessage(maintenanceMessage, getErrorMessage(noticeError));
      continue;
    }
    setButtonLoading(sendButton, false);

    // Decision: Did selected period bump any bookings?
    const facilityName = allFacilities.find((facility) => facility.id === noticeDetails.facility_id).facility_name;
    let successMessage = `Successfully noticed: ${facilityName} is closed on ${formatDate(noticeDetails.maintenance_date)}, ${formatHour(Number(noticeDetails.start_hour))}–${formatHour(Number(noticeDetails.end_hour))} (${noticeResult.issue_text}).`;
    if (noticeResult.bumped_booking_count > 0) {
      // Yes → Auto Inform students with bumped bookings (done in the database)
      successMessage += ` ${noticeResult.bumped_booking_count} booking(s) were cancelled and the students were informed.`;
    } else {
      successMessage += ' No bookings were affected.';
    }

    // Output: Display Successfully Noticed → End
    showMessage(maintenanceMessage, successMessage, 'is-success');
    showToast('Maintenance notice posted.');
    maintenanceForm.reset();
    document.getElementById('maintenance-date-input').value = getLibraryTodayDateString();
    document.getElementById('maintenance-end-select').value = String(libraryPolicies.library_closing_hour);
    document.getElementById('other-issue-field').hidden = true;
    loadMaintenancePeriods();
    loadBookings();
  }
}

async function loadMaintenancePeriods() {
  const maintenanceContainer = document.getElementById('maintenance-container');
  let maintenancePeriods = [];
  try {
    maintenancePeriods = await retrieveUpcomingMaintenancePeriods();
  } catch (loadError) {
    maintenanceContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(loadError) });
    return refreshIcons();
  }
  maintenanceContainer.innerHTML = maintenancePeriods.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Upcoming maintenance</caption>
      <thead><tr><th>Facility</th><th>When</th><th>Issue</th></tr></thead>
      <tbody>${maintenancePeriods.map((maintenancePeriod) => `
        <tr>
          <td data-label="Facility">${escapeHtml(maintenancePeriod.facilities.facility_name)}<br><small>Level ${maintenancePeriod.facilities.floor_level}</small></td>
          <td data-label="When">${formatDate(maintenancePeriod.maintenance_start)}<br><small>${formatTime(maintenancePeriod.maintenance_start)}–${formatTime(maintenancePeriod.maintenance_end)}</small></td>
          <td data-label="Issue">${escapeHtml(MAINTENANCE_ISSUE_LABELS[maintenancePeriod.maintenance_issue])}${maintenancePeriod.other_issue_details ? `: ${escapeHtml(maintenancePeriod.other_issue_details)}` : ''}</td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'wrench', title: 'No maintenance planned' });
  refreshIcons();
}

/* ================= Start ================= */
[bookingsDateInput, document.getElementById('bookings-facility-filter'), document.getElementById('bookings-status-filter')]
  .forEach((filterElement) => filterElement.addEventListener('change', loadBookings));

await loadFacilities();
loadBookings();
loadMaintenancePeriods();
maintenanceNoticeFlow();

// Real-time: re-fetch whenever rooms, bookings or maintenance periods change
subscribeToTableChanges({
  channelName: 'facility-management',
  tableNames: ['facilities', 'facility_bookings', 'facility_maintenance_periods'],
  onChange: async () => { await loadFacilities(); await loadBookings(); await loadMaintenancePeriods(); },
});

// History tab (Module 5): past and cancelled room bookings, finished maintenance
startHistoryTab({ loadHistoryItems: () => loadRoomBookingHistory({ isStaff: true }), realtimeTables: ['facility_bookings', 'facility_maintenance_periods'], showPerson: true });

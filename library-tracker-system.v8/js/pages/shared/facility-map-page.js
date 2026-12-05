/**
 * MODULE 5 — Facility & Study Room Booking (students and staff)
 *   5.1 Student  Create Facilities & Study Room Booking
 *   5.2 Both     View Room Availability & Bookings
 *   5.3 Student  Edit Bookings Date & Time
 *   5.4 Student  Cancel Room Bookings
 *   5.5 Both     Digital Map
 * Staff see 5.2 and 5.5 here; their own flowcharts (5.1, 5.3, 5.4 Staff) are on Facility Management.
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FACILITY_TYPE_LABELS, MAP_LEVELS, MAXIMUM_BOOKING_DAYS_AHEAD, STATIC_FLOOR_ZONES, bookRoom, buildTimeslotRows, cancelRoomBooking,
  checkSelectedRoomStillAvailable, filterFacilitiesByRoomType, getOpeningHours, isRoomAlreadyBookedError,
  retrieveFacilities, retrieveOwnBookings, retrieveRoomTimeslots, updateBookingPeriod, validateReason,
} from '../../modules/module-5-facilities-and-room-booking.js';
import {
  confirmAction, createFormSubmissionWaiter, escapeHtml, fetchLibraryPolicies, formatDate, formatTime, getErrorMessage,
  getLibraryTodayDateString, icon, openModal, refreshIcons, renderEmptyState, setButtonLoading, setupTabs, showToast, waitForAnswerButton,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadRoomBookingHistory } from '../../core/history-sources.js';

// Start → Staff/Student Opens Facility & Study Room Booking
const userProfile = await startProtectedPage({ activePageKey: 'facility-map', pageTitle: 'Facility & Study Room Booking' });
const isStaffUser = isStaffProfile(userProfile);
const libraryPolicies = await fetchLibraryPolicies();
const todayDateString = getLibraryTodayDateString();
const SLOT_STATE_LABELS = { free: 'Free', booked: 'Booked', mine: 'Your booking', maintenance: 'Maintenance', past: 'Passed' };

const { selectTab } = setupTabs(document.getElementById('facility-page-tabs'));
if (isStaffUser) {
  // Staff book, edit and cancel from Facility Management, so only 5.2 and 5.5 are shown here
  document.getElementById('book-room-tab').hidden = true;
  document.getElementById('my-bookings-tab').hidden = true;
  document.getElementById('manage-facilities-link').hidden = false;
  selectTab(document.getElementById('availability-tab'));
} else if (window.location.hash === '#my-bookings') {
  selectTab(document.getElementById('my-bookings-tab'));
}
document.getElementById('booking-rules-text').textContent =
  `Open ${libraryPolicies.library_opening_hour}:00–${libraryPolicies.library_closing_hour}:00. Book in 1-hour slots, up to ${libraryPolicies.maximum_booking_hours_per_day} hour(s) per day, up to ${MAXIMUM_BOOKING_DAYS_AHEAD} days ahead.`;

let allFacilities = [];

function formatHour(hour) {
  return `${String(hour).padStart(2, '0')}:00`;
}

function showMessage(containerElement, message, variant = 'is-danger') {
  containerElement.innerHTML = message
    ? `<div class="notice ${variant}" style="margin:0.75rem 0">${icon(variant === 'is-success' ? 'circle-check' : 'circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

/** A rooms × hours table. The selected room (if any) is underlined. */
function renderTimeslotTable(timeslotRows, selectedFacilityId = null) {
  if (timeslotRows.length === 0) return renderEmptyState({ iconName: 'door-closed', title: 'No bookable rooms of this type' });
  const openingHours = getOpeningHours(libraryPolicies);
  let tableHtml = `<table class="timeslot-table"><caption class="visually-hidden">Room timeslots</caption><thead><tr><th scope="col">Room</th>`;
  for (const hour of openingHours) tableHtml += `<th scope="col">${hour}</th>`;
  tableHtml += '</tr></thead><tbody>';
  for (const timeslotRow of timeslotRows) {
    const facility = timeslotRow.facility;
    tableHtml += `<tr class="timeslot-row ${facility.id === selectedFacilityId ? 'is-selected' : ''}">
      <th scope="row">${escapeHtml(facility.facility_name)}<br><small class="text-muted">Level ${facility.floor_level} · ${facility.capacity} seats</small></th>`;
    for (const slot of timeslotRow.slotStates) {
      tableHtml += `<td class="timeslot-cell is-${slot.slotState}" title="${formatHour(slot.hour)} ${SLOT_STATE_LABELS[slot.slotState]}"><span class="visually-hidden">${formatHour(slot.hour)} ${SLOT_STATE_LABELS[slot.slotState]}</span></td>`;
    }
    tableHtml += '</tr>';
  }
  return tableHtml + '</tbody></table>';
}

/* =====================================================================
   Flowchart 5.1 Student — Create Facilities & Study Room Booking
   Check Facilities & Study Room Database → Select Available Room, Date & Time → Is Selected Room Still Available?
     No  → Display Room is Already Booked → back to Select Available Room, Date & Time
     Yes → Book Room → Update Booked Room to Facility & Study Room Database → Display Room Booked → End
   ===================================================================== */
const bookingForm = document.getElementById('room-booking-form');
const bookingRoomSelect = document.getElementById('booking-room-select');
const bookingDateInput = document.getElementById('booking-date-input');
const bookingStartSelect = document.getElementById('booking-start-select');
const bookingDurationSelect = document.getElementById('booking-duration-select');
const roomBookingMessage = document.getElementById('room-booking-message');
const bookingFormWaiter = createFormSubmissionWaiter(bookingForm);

bookingDateInput.value = todayDateString;
bookingDateInput.min = todayDateString;
bookingDateInput.max = getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD);
for (const hour of getOpeningHours(libraryPolicies)) bookingStartSelect.innerHTML += `<option value="${hour}">${formatHour(hour)}</option>`;
for (let hours = 1; hours <= libraryPolicies.maximum_booking_hours_per_day; hours++) bookingDurationSelect.innerHTML += `<option value="${hours}">${hours} hour${hours > 1 ? 's' : ''}</option>`;

/** Shows the chosen room's timeslots for the chosen date, so the student can see what is free. */
async function showSelectedRoomTimeslots() {
  const selectedFacility = allFacilities.find((facility) => facility.id === bookingRoomSelect.value);
  const timeslotsElement = document.getElementById('selected-room-timeslots');
  if (!selectedFacility || !bookingDateInput.value) { timeslotsElement.innerHTML = ''; return; }
  const scheduleRows = await retrieveRoomTimeslots(bookingDateInput.value);
  timeslotsElement.innerHTML = `<p class="form-label">${escapeHtml(selectedFacility.facility_name)} on ${formatDate(bookingDateInput.value)}</p>
    <div class="table-wrapper">${renderTimeslotTable(buildTimeslotRows([selectedFacility], scheduleRows, bookingDateInput.value, libraryPolicies))}</div>`;
}
bookingRoomSelect.addEventListener('change', showSelectedRoomTimeslots);
bookingDateInput.addEventListener('change', showSelectedRoomTimeslots);

async function createRoomBookingFlow() {
  // Check Facilities & Study Room Database (rooms that can be booked online and are open)
  allFacilities = await retrieveFacilities();
  bookingRoomSelect.innerHTML = '<option value="">Choose a room…</option>';
  for (const facility of allFacilities) {
    if (!facility.is_bookable || facility.facility_status !== 'available') continue;
    bookingRoomSelect.innerHTML += `<option value="${facility.id}">${escapeHtml(facility.facility_name)} · Level ${facility.floor_level} · ${facility.capacity} seats</option>`;
  }

  // The "No" arrow of "Is Selected Room Still Available?" returns to this loop
  while (true) {
    // Input: Select Available Room, Date & Time
    const bookingChoice = await bookingFormWaiter.nextSubmission();
    if (bookingChoice === null) return;
    const validationErrors = {};
    if (!bookingChoice.facility_id) validationErrors.facility_id = 'Choose a room.';
    if (!bookingChoice.booking_date) validationErrors.booking_date = 'Choose a date.';
    showFieldErrors(bookingForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) continue;

    const facilityId = bookingChoice.facility_id;
    const startHour = Number(bookingChoice.start_hour);
    const durationHours = Number(bookingChoice.duration_hours);
    const bookButton = document.getElementById('book-room-button');
    setButtonLoading(bookButton, true, 'Checking…');

    // Decision: Is Selected Room Still Available? (fresh data, and the booking must end by closing time)
    let availability = { isAvailable: false, reason: `the library closes at ${formatHour(libraryPolicies.library_closing_hour)}` };
    if (startHour + durationHours <= libraryPolicies.library_closing_hour) {
      availability = await checkSelectedRoomStillAvailable(facilityId, bookingChoice.booking_date, startHour, durationHours);
    }
    if (!availability.isAvailable) {
      // No → Display Room is Already Booked → back to Select Available Room, Date & Time
      setButtonLoading(bookButton, false);
      showMessage(roomBookingMessage, `Room is already booked: ${availability.reason}. Please choose another room, date or time.`);
      await showSelectedRoomTimeslots();
      continue;
    }

    try {
      // Yes → Book Room → Update Booked Room to Facility & Study Room Database
      await bookRoom(facilityId, bookingChoice.booking_date, startHour, durationHours, bookingChoice.booking_purpose);
    } catch (bookingError) {
      setButtonLoading(bookButton, false);
      // Someone may have taken the slot a moment ago — that is still the "No" branch
      const message = isRoomAlreadyBookedError(bookingError) ? getErrorMessage(bookingError) : `Could not book: ${getErrorMessage(bookingError)}`;
      showMessage(roomBookingMessage, message);
      await showSelectedRoomTimeslots();
      continue;
    }

    // Output: Display Room Booked → End
    setButtonLoading(bookButton, false);
    const bookedFacility = allFacilities.find((facility) => facility.id === facilityId);
    showMessage(roomBookingMessage, `Room booked: ${bookedFacility.facility_name}, ${formatDate(bookingChoice.booking_date)} ${formatHour(startHour)}–${formatHour(startHour + durationHours)}.`, 'is-success');
    showToast(`Room booked: ${bookedFacility.facility_name}.`);
    await showSelectedRoomTimeslots();
    loadMyBookings();
    return;
  }
}

/** Keeps the booking form ready for the next booking after each run of flowchart 5.1. */
async function keepRoomBookingFlowRunning() {
  while (true) {
    try {
      await createRoomBookingFlow();
    } catch (flowError) {
      showMessage(roomBookingMessage, getErrorMessage(flowError));
    }
  }
}

/* =====================================================================
   Flowchart 5.2 Staff/Student — View Room Availability & Bookings
   Retrieve data → Display Today's Facility & Study Room Timeslots → loop:
     Search and Filter by Date? Yes → Display Date Timeslots
       No → Search and Filter by Room Type? Yes → Display Room Type Timeslots
     End Searching? No → back to the filters; Yes → End
   ===================================================================== */
const availabilityForm = document.getElementById('availability-search-form');
const availabilityDateInput = document.getElementById('availability-date-input');
const availabilityRoomTypeSelect = document.getElementById('availability-room-type-select');
const availabilityContainer = document.getElementById('availability-container');
const availabilityFormWaiter = createFormSubmissionWaiter(availabilityForm);

availabilityDateInput.min = todayDateString;
availabilityDateInput.max = getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD);
availabilityRoomTypeSelect.innerHTML = '<option value="">All room types</option>';
for (const [facilityType, label] of Object.entries(FACILITY_TYPE_LABELS)) {
  availabilityRoomTypeSelect.innerHTML += `<option value="${facilityType}">${label}</option>`;
}

let shownAvailabilityDate = todayDateString;
let shownAvailabilityRoomType = '';

async function displayAvailabilityTimeslots(headingText) {
  const scheduleRows = await retrieveRoomTimeslots(shownAvailabilityDate);
  const shownFacilities = filterFacilitiesByRoomType(allFacilities, shownAvailabilityRoomType);
  document.getElementById('availability-heading').textContent = headingText;
  availabilityContainer.innerHTML = renderTimeslotTable(buildTimeslotRows(shownFacilities, scheduleRows, shownAvailabilityDate, libraryPolicies));
  refreshIcons();
}

async function viewRoomAvailabilityFlow() {
  // Retrieve data from Facility & Study Room Database
  allFacilities = await retrieveFacilities();

  // Output: Display Today's Facility & Study Room Timeslots
  shownAvailabilityDate = todayDateString;
  shownAvailabilityRoomType = '';
  availabilityDateInput.value = todayDateString;
  availabilityRoomTypeSelect.value = '';
  availabilityForm.querySelectorAll('input, select, button').forEach((formControl) => { formControl.disabled = false; });
  await displayAvailabilityTimeslots(`Today's timeslots (${formatDate(todayDateString)})`);

  // The "No" arrow of "End Searching?" returns to this loop
  while (true) {
    const searchValues = await availabilityFormWaiter.nextSubmission();
    // Decision: End Searching? Yes → End
    if (searchValues === null) break;

    if (searchValues.search_date && searchValues.search_date !== shownAvailabilityDate) {
      // Decision: Search and Filter by Date? Yes → Display Date Timeslots
      shownAvailabilityDate = searchValues.search_date;
      shownAvailabilityRoomType = searchValues.room_type;
      await displayAvailabilityTimeslots(`Timeslots for ${formatDate(shownAvailabilityDate)}`);
    } else if (searchValues.room_type !== shownAvailabilityRoomType) {
      // No → Search and Filter by Room Type? Yes → Display Room Type Timeslots
      shownAvailabilityRoomType = searchValues.room_type;
      const roomTypeLabel = FACILITY_TYPE_LABELS[shownAvailabilityRoomType] || 'All room types';
      await displayAvailabilityTimeslots(`${roomTypeLabel} timeslots for ${formatDate(shownAvailabilityDate)}`);
    }
    // No filter changed → nothing new to show; End Searching? No → back to the filters
  }

  // End: the filters stay disabled until the user starts a new search
  availabilityForm.querySelectorAll('input, select, #search-availability-button').forEach((formControl) => { formControl.disabled = true; });
  document.getElementById('availability-heading').innerHTML = 'Searching ended. <button type="button" class="button button-ghost button-small" id="search-again-button">Search again</button>';
}

document.getElementById('end-searching-button').addEventListener('click', () => availabilityFormWaiter.cancelPendingSubmission());
document.getElementById('availability-heading').addEventListener('click', (event) => {
  if (event.target.closest('#search-again-button')) viewRoomAvailabilityFlow();
});

/* =====================================================================
   Flowchart 5.5 Staff/Students — Digital Map
   Retrieve Map and Facilities Location → Map Level 1? Yes → Display Map Level 1
     No → Map Level 2? Yes → Display Map Level 2; No → Display Map Level 3
   → Facility Selected? Yes → Display Room Type Timeslots → End; No → End
   ===================================================================== */
const floorMapElement = document.getElementById('floor-map');
const mapRoomTimeslotsElement = document.getElementById('map-room-timeslots');
let selectedMapLevel = 1;
let mapRunNumber = 0;          // a newer run (another level) makes an older run stop waiting
let selectedMapFacilityId = null;

function getMapZoneClass(facility) {
  if (!facility.is_bookable) return 'is-not-bookable';
  if (facility.facility_status !== 'available') return 'is-unavailable';
  return 'is-available';
}

function displayMapLevel(mapLevel) {
  let mapHtml = '';
  for (const staticZone of STATIC_FLOOR_ZONES[mapLevel] || []) {
    mapHtml += `<div class="floor-map-zone is-static ${staticZone.isShelf ? 'is-shelf' : ''}" aria-hidden="true"
      style="left:${staticZone.left}%;top:${staticZone.top}%;width:${staticZone.width}%;height:${staticZone.height}%">${escapeHtml(staticZone.label)}</div>`;
  }
  for (const facility of allFacilities) {
    if (facility.floor_level !== mapLevel) continue;
    mapHtml += `
      <button type="button" class="floor-map-zone ${getMapZoneClass(facility)}" data-answer="${facility.id}" aria-pressed="${facility.id === selectedMapFacilityId}"
              aria-label="${escapeHtml(facility.facility_name)}, ${escapeHtml(FACILITY_TYPE_LABELS[facility.facility_type])}"
              style="left:${facility.map_position_left}%;top:${facility.map_position_top}%;width:${facility.map_width}%;height:${facility.map_height}%">
        <span>${escapeHtml(facility.facility_name)}</span><small>${escapeHtml(facility.facility_location || '')}</small>
      </button>`;
  }
  floorMapElement.innerHTML = mapHtml;
  document.querySelectorAll('#map-level-selector [data-map-level]').forEach((levelButton) => {
    levelButton.setAttribute('aria-selected', String(Number(levelButton.dataset.mapLevel) === mapLevel));
  });
}

async function displayRoomTypeTimeslots(selectedFacility) {
  const scheduleRows = await retrieveRoomTimeslots(todayDateString);
  const sameTypeFacilities = filterFacilitiesByRoomType(allFacilities, selectedFacility.facility_type);
  mapRoomTimeslotsElement.innerHTML = `
    <div class="card-header"><h3 style="margin:0">${escapeHtml(selectedFacility.facility_name)}</h3>${selectedFacility.facility_code ? `<span class="chip">${escapeHtml(selectedFacility.facility_code)}</span>` : ''}</div>
    <dl class="detail-list" style="margin-bottom:1rem">
      <dt>Type</dt><dd>${escapeHtml(FACILITY_TYPE_LABELS[selectedFacility.facility_type])}</dd>
      <dt>Location</dt><dd>Level ${selectedFacility.floor_level}${selectedFacility.facility_location ? ` · ${escapeHtml(selectedFacility.facility_location)}` : ''}</dd>
      <dt>Capacity</dt><dd>${selectedFacility.capacity} people</dd>
      <dt>Equipment</dt><dd>${escapeHtml(selectedFacility.amenities || '—')}</dd>
    </dl>
    ${selectedFacility.maintenance_notice ? `<div class="notice is-warning" style="margin-bottom:1rem">${icon('wrench')}<p>${escapeHtml(selectedFacility.maintenance_notice)}</p></div>` : ''}
    <p class="form-label">Today's ${escapeHtml(FACILITY_TYPE_LABELS[selectedFacility.facility_type].toLowerCase())} timeslots</p>
    ${selectedFacility.is_bookable
      ? `<div class="table-wrapper">${renderTimeslotTable(buildTimeslotRows(sameTypeFacilities, scheduleRows, todayDateString, libraryPolicies), selectedFacility.id)}</div>`
      : '<p class="text-muted">This area is open for walk-in use — no booking needed.</p>'}`;
  refreshIcons();
}

async function openDigitalMapFlow(mapLevel) {
  mapRunNumber += 1;
  const thisRunNumber = mapRunNumber;

  // Retrieve Map and Facilities Location
  allFacilities = await retrieveFacilities();

  // Decision: Map Level 1? → Map Level 2? → otherwise Level 3
  if (mapLevel === 1) {
    displayMapLevel(1);
  } else if (mapLevel === 2) {
    displayMapLevel(2);
  } else {
    displayMapLevel(3);
  }

  // Decision: Facility Selected? (No → End: the user leaves or picks another level, which starts a new run)
  const selectedFacilityId = await waitForAnswerButton(floorMapElement);
  if (thisRunNumber !== mapRunNumber) return;

  // Yes → Display Room Type Timeslots → End
  selectedMapFacilityId = selectedFacilityId;
  const selectedFacility = allFacilities.find((facility) => facility.id === selectedFacilityId);
  await displayRoomTypeTimeslots(selectedFacility);
  if (window.innerWidth < 1024) mapRoomTimeslotsElement.scrollIntoView({ behavior: 'smooth', block: 'start' });
  openDigitalMapFlow(selectedMapLevel); // ready for the next selection on the same level
}

document.getElementById('map-level-selector').addEventListener('click', (event) => {
  const levelButton = event.target.closest('[data-map-level]');
  if (!levelButton) return;
  selectedMapLevel = Number(levelButton.dataset.mapLevel);
  if (!MAP_LEVELS.includes(selectedMapLevel)) selectedMapLevel = 1;
  openDigitalMapFlow(selectedMapLevel);
});

/* =====================================================================
   My bookings (students) — list for flowcharts 5.3 and 5.4
   ===================================================================== */
let myUpcomingBookings = [];

async function loadMyBookings() {
  if (isStaffUser) return;
  const myBookingsList = document.getElementById('my-bookings-list');
  let ownBookings;
  try {
    ownBookings = await retrieveOwnBookings(userProfile.id);
  } catch (loadError) {
    myBookingsList.innerHTML = `<li>${renderEmptyState({ iconName: 'circle-alert', title: 'Could not load bookings', message: getErrorMessage(loadError) })}</li>`;
    return refreshIcons();
  }
  myUpcomingBookings = ownBookings.upcomingBookings;
  document.getElementById('upcoming-bookings-count').textContent = myUpcomingBookings.length;

  if (myUpcomingBookings.length === 0) {
    myBookingsList.innerHTML = `<li>${renderEmptyState({ iconName: 'calendar', title: 'No upcoming bookings' })}</li>`;
  } else {
    myBookingsList.innerHTML = myUpcomingBookings.map((booking) => {
      const hasStarted = new Date(booking.booking_start) <= new Date();
      return `
      <li class="item-list-row">
        <span class="item-list-icon">${icon('door-open')}</span>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(booking.facilities.facility_name)}</p>
          <p class="item-list-meta">${formatDate(booking.booking_start)} · ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}${booking.booking_purpose ? ` · ${escapeHtml(booking.booking_purpose)}` : ''}</p>
        </div>
        ${hasStarted ? '<span class="status-badge is-success">In use now</span>' : `
        <div class="item-list-actions">
          <button class="button button-secondary button-small" data-edit-booking="${booking.id}">${icon('calendar-clock')} Edit date &amp; time</button>
          <button class="button button-ghost button-small" data-cancel-booking="${booking.id}">${icon('x')} Cancel</button>
        </div>`}
      </li>`;
    }).join('');
  }

  const cancelledList = document.getElementById('cancelled-bookings-list');
  cancelledList.innerHTML = ownBookings.cancelledBookings.length === 0
    ? '<li class="text-muted" style="padding:0.5rem 0">None in the last two weeks.</li>'
    : ownBookings.cancelledBookings.map((booking) => `
      <li class="item-list-row">
        <span class="item-list-icon">${icon('calendar-x')}</span>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(booking.facilities.facility_name)} · ${formatDate(booking.booking_start)} ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</p>
          <p class="item-list-meta">Cancelled by ${booking.cancelled_by === 'student' ? 'you' : booking.cancelled_by === 'maintenance' ? 'the library (maintenance)' : 'the library'}${booking.cancellation_reason ? ` — ${escapeHtml(booking.cancellation_reason)}` : ''}</p>
        </div>
      </li>`).join('');
  refreshIcons();
}

// Input: Select Booked Facility (5.3 Edit / 5.4 Cancel)
document.getElementById('my-bookings-list').addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-booking]');
  const cancelButton = event.target.closest('[data-cancel-booking]');
  if (editButton) editBookingDateAndTimeFlow(myUpcomingBookings.find((booking) => booking.id === editButton.dataset.editBooking));
  if (cancelButton) cancelRoomBookingFlow(myUpcomingBookings.find((booking) => booking.id === cancelButton.dataset.cancelBooking));
});

/* =====================================================================
   Flowchart 5.3 Student — Edit Bookings Date & Time
   Select Booked Facility → Edit Date & Time?  No → End
     Yes → Display Timeslots → Edit Date & Time → Confirm Changes?  No → End
       Yes → Update Selected Period to Facility & Study Room Timeslots → Display Change Success → End
   ===================================================================== */
async function editBookingDateAndTimeFlow(booking) {
  const bookingDateString = new Date(booking.booking_start).toLocaleDateString('en-CA', { timeZone: 'Asia/Kuala_Lumpur' });
  const currentStartHour = Number(formatTime(booking.booking_start).slice(0, 2));
  const currentDurationHours = Math.round((new Date(booking.booking_end) - new Date(booking.booking_start)) / 3600000);

  const { modalElement, closeModal } = openModal({
    title: 'Edit booking date & time',
    isWide: true,
    bodyHtml: `
      <p><strong>${escapeHtml(booking.facilities.facility_name)}</strong><br>
        Now: ${formatDate(booking.booking_start)} · ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</p>
      <div id="edit-decision-buttons" class="cluster">
        <p style="margin:0">Edit the date &amp; time of this booking?</p>
        <button type="button" class="button button-primary button-small" data-answer="yes">Yes, edit</button>
        <button type="button" class="button button-secondary button-small" data-answer="no">No</button>
      </div>
      <form id="edit-period-form" class="form-grid has-two-columns" hidden novalidate style="margin-top:1rem">
        <div class="form-field"><label class="form-label" for="edit-booking-date">Date</label>
          <input class="form-input" type="date" id="edit-booking-date" name="booking_date" value="${bookingDateString}" min="${todayDateString}" max="${getLibraryTodayDateString(MAXIMUM_BOOKING_DAYS_AHEAD)}"></div>
        <div class="form-field"><label class="form-label" for="edit-booking-start">Start time</label>
          <select class="form-select" id="edit-booking-start" name="start_hour">
            ${getOpeningHours(libraryPolicies).map((hour) => `<option value="${hour}" ${hour === currentStartHour ? 'selected' : ''}>${formatHour(hour)}</option>`).join('')}
          </select></div>
        <div class="form-field"><label class="form-label" for="edit-booking-duration">Duration</label>
          <select class="form-select" id="edit-booking-duration" name="duration_hours">
            ${Array.from({ length: libraryPolicies.maximum_booking_hours_per_day }, (_, index) => `<option value="${index + 1}" ${index + 1 === currentDurationHours ? 'selected' : ''}>${index + 1} hour${index ? 's' : ''}</option>`).join('')}
          </select></div>
        <div class="spans-full" id="edit-timeslots"></div>
        <div class="spans-full" id="edit-booking-message" aria-live="assertive"></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="edit-period-form" id="save-period-button" hidden>Save new time</button>',
    onClose: () => editFormWaiter.cancel(),
  });
  const editForm = modalElement.querySelector('#edit-period-form');
  const editFormWaiter = createFormSubmissionWaiter(editForm);
  const editMessage = modalElement.querySelector('#edit-booking-message');

  // Decision: Edit Date & Time?
  const editAnswer = await waitForAnswerButton(modalElement.querySelector('#edit-decision-buttons'));
  if (editAnswer === 'no') {
    closeModal();
    return; // No → End
  }

  // Yes → Display Timeslots (this room, the chosen date; your current booking shows as "Your booking")
  modalElement.querySelector('#edit-decision-buttons').hidden = true;
  editForm.hidden = false;
  modalElement.querySelector('#save-period-button').hidden = false;
  async function displayEditTimeslots() {
    const dateString = modalElement.querySelector('#edit-booking-date').value;
    if (!dateString) return;
    const scheduleRows = await retrieveRoomTimeslots(dateString);
    const bookedFacility = allFacilities.find((facility) => facility.id === booking.facility_id);
    if (!bookedFacility) return;
    modalElement.querySelector('#edit-timeslots').innerHTML = `<div class="table-wrapper">${renderTimeslotTable(buildTimeslotRows([bookedFacility], scheduleRows, dateString, libraryPolicies))}</div>`;
  }
  modalElement.querySelector('#edit-booking-date').addEventListener('change', displayEditTimeslots);
  await displayEditTimeslots();

  while (true) {
    // Input: Edit Date & Time
    const newPeriod = await editFormWaiter.nextSubmission();
    if (newPeriod === null) return;
    const newStartHour = Number(newPeriod.start_hour);
    const newDurationHours = Number(newPeriod.duration_hours);

    // Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Move your ${booking.facilities.facility_name} booking to ${formatDate(newPeriod.booking_date)}, ${formatHour(newStartHour)}–${formatHour(newStartHour + newDurationHours)}?`,
      confirmLabel: 'Yes, change it',
    });
    if (!isChangeConfirmed) {
      closeModal();
      return; // No → End
    }

    const saveButton = modalElement.querySelector('#save-period-button');
    setButtonLoading(saveButton, true, 'Saving…');
    try {
      // Yes → Update Selected Period to Facility & Study Room Timeslots
      await updateBookingPeriod(booking.id, newPeriod.booking_date, newStartHour, newDurationHours);
    } catch (updateError) {
      // The database refused (e.g. the new time is taken) — show why and let the student pick again
      setButtonLoading(saveButton, false);
      showMessage(editMessage, getErrorMessage(updateError));
      await displayEditTimeslots();
      continue;
    }

    // Output: Display Change Success → End
    closeModal();
    showToast(`Booking changed: ${booking.facilities.facility_name}, ${formatDate(newPeriod.booking_date)} ${formatHour(newStartHour)}–${formatHour(newStartHour + newDurationHours)}.`);
    loadMyBookings();
    return;
  }
}

/* =====================================================================
   Flowchart 5.4 Student — Cancel Room Bookings
   Select Booked Facility → Write reason of deletion → Confirm Cancel?
     No  → End
     Yes → Delete Selected Booking → Display Booking Cancelled → End
   ===================================================================== */
async function cancelRoomBookingFlow(booking) {
  const { modalElement, closeModal } = openModal({
    title: 'Cancel room booking',
    bodyHtml: `
      <p><strong>${escapeHtml(booking.facilities.facility_name)}</strong> · ${formatDate(booking.booking_start)} ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}</p>
      <form id="cancel-booking-form" class="form-field" novalidate>
        <label class="form-label" for="cancel-reason-input">Reason for cancelling</label>
        <textarea class="form-textarea" id="cancel-reason-input" name="cancellation_reason" maxlength="300" placeholder="e.g. Our group meeting was moved"></textarea>
        <span class="form-error" data-error-for="cancellation_reason" hidden></span>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Keep booking</button><button class="button button-danger" type="submit" form="cancel-booking-form" id="cancel-booking-button">Cancel booking</button>',
    onClose: () => reasonFormWaiter.cancel(),
  });
  const reasonForm = modalElement.querySelector('#cancel-booking-form');
  const reasonFormWaiter = createFormSubmissionWaiter(reasonForm);

  while (true) {
    // Input: Write reason of deletion
    const reasonValues = await reasonFormWaiter.nextSubmission();
    if (reasonValues === null) return;
    const reasonError = validateReason(reasonValues.cancellation_reason);
    showFieldErrors(reasonForm, { cancellation_reason: reasonError });
    if (reasonError) continue;

    // Decision: Confirm Cancel?
    const isCancelConfirmed = await confirmAction({
      title: 'Confirm cancel?',
      message: 'The time slot will be released for other students.',
      confirmLabel: 'Yes, cancel it', isDanger: true,
    });
    if (!isCancelConfirmed) {
      closeModal();
      return; // No → End
    }

    try {
      // Yes → Delete Selected Booking
      await cancelRoomBooking(booking.id, reasonValues.cancellation_reason);
    } catch (cancelError) {
      showFieldErrors(reasonForm, { cancellation_reason: getErrorMessage(cancelError) });
      continue;
    }
    // Output: Display Booking Cancelled → End
    closeModal();
    showToast('Booking cancelled.', 'information');
    loadMyBookings();
    return;
  }
}

/* ================= Start ================= */
allFacilities = await retrieveFacilities();
if (!isStaffUser) {
  keepRoomBookingFlowRunning();
  loadMyBookings();
}
viewRoomAvailabilityFlow();
openDigitalMapFlow(selectedMapLevel);

// Real-time: rooms and the student's own bookings; other people's bookings are re-read every 60 seconds
async function refreshAfterChange() {
  allFacilities = await retrieveFacilities();
  if (!availabilityForm.querySelector('#search-availability-button').disabled) {
    await displayAvailabilityTimeslots(document.getElementById('availability-heading').textContent);
  }
  if (!isStaffUser) {
    await showSelectedRoomTimeslots();
    await loadMyBookings();
  }
}
subscribeToTableChanges({
  channelName: 'facility-booking',
  tableNames: ['facilities', 'facility_bookings', 'facility_maintenance_periods'],
  onChange: refreshAfterChange,
  fallbackIntervalMilliseconds: 60000,
});

// History tab (Module 5): room bookings that are over or cancelled
startHistoryTab({ loadHistoryItems: () => loadRoomBookingHistory({ userId: userProfile.id }), realtimeTables: ['facility_bookings'] });

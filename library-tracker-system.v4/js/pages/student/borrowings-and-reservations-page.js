/**
 * MODULE 3 (Student) — Borrowing History and My Reservations
 *   3.2 Student  View Borrowing History
 *   3.3 Student  Edit Reservation Details
 *   3.4 Student  Cancel Reservation
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  cancelReservation, getLastPickupDate, isReservationPending, renewBorrowing, retrieveOwnBorrowingRecords,
  retrieveOwnReservations, updateReservationRecord, validateReservationChanges,
} from '../../modules/module-3-borrowing-and-reservations.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate,
  formatDateTime, getBorrowingDisplayStatus, getErrorMessage, getLibraryTodayDateString, icon, openModal, refreshIcons,
  renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadBorrowingHistory } from '../../core/history-sources.js';

const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'borrowings-and-reservations', pageTitle: 'Borrowings & Reservations' });
const libraryPolicies = await fetchLibraryPolicies();

const { selectTab } = setupTabs(document.getElementById('borrowing-tabs'));
if (window.location.hash === '#reservations') selectTab(document.getElementById('reservations-tab'));

document.getElementById('borrowing-rules-text').textContent =
  `Loans last ${libraryPolicies.loan_period_days} days. A reserved book is kept for you for ${libraryPolicies.reservation_hold_days} day(s). `
  + `Late returns cost ${formatCurrency(libraryPolicies.overdue_fine_per_day)}/day.`;

/* =====================================================================
   Flowchart 3.2 Student — View Borrowing History
   Open Borrowing History → Retrieve Own Borrowing Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Book, Dates and Status → End
   ===================================================================== */
const borrowingHistoryContainer = document.getElementById('borrowing-history-container');

async function viewBorrowingHistory() {
  borrowingHistoryContainer.innerHTML = renderLoadingState();

  // Retrieve Own Borrowing Records
  let borrowingRecords;
  try {
    borrowingRecords = await retrieveOwnBorrowingRecords(userProfile.id);
  } catch (loadError) {
    borrowingHistoryContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load your records', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }

  // Decision: Records Found?
  if (borrowingRecords.length === 0) {
    // No → Display No Records Found
    borrowingHistoryContainer.innerHTML = renderEmptyState({ iconName: 'history', title: 'No records found', message: 'Books you borrow at the counter will appear here.' });
    refreshIcons();
    return;
  }

  // Yes → Display Book, Dates and Status
  borrowingHistoryContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your borrowing history</caption>
      <thead><tr><th>Book</th><th>Borrowed</th><th>Due</th><th>Returned</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${borrowingRecords.map((borrowing) => {
        const displayStatus = getBorrowingDisplayStatus(borrowing);
        const canRenew = borrowing.borrowing_status === 'borrowed' && displayStatus !== 'overdue' && borrowing.renewal_count < libraryPolicies.maximum_renewals;
        return `
        <tr>
          <td data-label="Book"><span class="table-primary-text">${escapeHtml(borrowing.book_items.books.title)}</span><br><small>${escapeHtml(borrowing.book_items.item_barcode)}</small></td>
          <td data-label="Borrowed">${formatDate(borrowing.borrowed_at)}</td>
          <td data-label="Due">${formatDate(borrowing.due_date)}</td>
          <td data-label="Returned">${borrowing.returned_at ? formatDate(borrowing.returned_at) : '—'}</td>
          <td data-label="Status">${createStatusBadge(displayStatus)}</td>
          <td class="table-actions">${canRenew ? `<button class="button button-ghost button-small" data-renew-borrowing="${borrowing.id}">${icon('refresh-cw')} Renew</button>` : ''}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

// Self-renewal from the library's DFD (not part of flowchart 3.2): one renewal while not overdue
borrowingHistoryContainer.addEventListener('click', async (event) => {
  const renewButton = event.target.closest('[data-renew-borrowing]');
  if (!renewButton) return;
  setButtonLoading(renewButton, true, 'Renewing…');
  try {
    const newDueDate = await renewBorrowing(renewButton.dataset.renewBorrowing);
    showToast(`Renewed. New due date: ${formatDate(newDueDate)}.`);
  } catch (renewError) {
    showToast(getErrorMessage(renewError), 'error');
  }
  viewBorrowingHistory();
});

/* ---------------------------------------------------------------------
   Open My Reservations (shared start of flowcharts 3.3 and 3.4)
   --------------------------------------------------------------------- */
const myReservationsContainer = document.getElementById('my-reservations-container');
let myReservations = [];

async function openMyReservations() {
  myReservationsContainer.innerHTML = renderLoadingState();
  try {
    myReservations = await retrieveOwnReservations(userProfile.id);
  } catch (loadError) {
    myReservationsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load reservations', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }

  let pendingCount = 0;
  for (const reservation of myReservations) {
    if (isReservationPending(reservation)) pendingCount += 1;
  }
  document.getElementById('pending-reservations-count').textContent = pendingCount;

  if (myReservations.length === 0) {
    myReservationsContainer.innerHTML = renderEmptyState({
      iconName: 'bookmark', title: 'No reservations yet', message: 'Reserve a book that is on the shelf and we will keep it for you.',
      actionHtml: '<a class="button button-secondary button-small" href="../shared/catalog.html">Open catalogue</a>',
    });
    refreshIcons();
    return;
  }

  myReservationsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your reservations</caption>
      <thead><tr><th>Book</th><th>Reserved</th><th>Pickup</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${myReservations.map((reservation) => `
        <tr>
          <td data-label="Book"><span class="table-primary-text">${escapeHtml(reservation.books.title)}</span><br>
            <small>${escapeHtml(reservation.books.shelf_location || '')}${reservation.book_items ? ` · copy ${escapeHtml(reservation.book_items.item_barcode)}` : ''}</small></td>
          <td data-label="Reserved">${formatDate(reservation.reserved_at)}</td>
          <td data-label="Pickup">${isReservationPending(reservation)
            ? `Planned ${formatDate(reservation.preferred_pickup_date)}<br><small>collect by ${formatDateTime(reservation.hold_expires_at)}</small>`
            : '—'}${reservation.reservation_note ? `<br><small>Note: ${escapeHtml(reservation.reservation_note)}</small>` : ''}</td>
          <td data-label="Status">${createStatusBadge(reservation.reservation_status)}</td>
          <td class="table-actions">
            ${isReservationPending(reservation) ? `<button class="button button-secondary button-small" data-edit-reservation="${reservation.id}">${icon('pencil')} Edit</button>` : ''}
            <button class="button button-ghost button-small" data-cancel-reservation="${reservation.id}">${icon('x')} Cancel</button>
          </td>
        </tr>`).join('')}</tbody>
    </table>`;
  refreshIcons();
}

// Input: Select Reservation
myReservationsContainer.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-reservation]');
  const cancelButton = event.target.closest('[data-cancel-reservation]');
  if (editButton) editReservationDetailsFlow(myReservations.find((reservation) => reservation.id === editButton.dataset.editReservation));
  if (cancelButton) cancelReservationFlow(myReservations.find((reservation) => reservation.id === cancelButton.dataset.cancelReservation));
});

/* =====================================================================
   Flowchart 3.3 Student — Edit Reservation Details
   Select Reservation → Edit Reservation Details → Valid Changes?
     No  → Show Error Message → back to Edit Reservation Details
     Yes → Confirm Changes?  No → End
                             Yes → Update Reservation Record → Show Success Message → End
   ===================================================================== */
async function editReservationDetailsFlow(reservation) {
  const lastPickupDate = getLastPickupDate(reservation);
  const { modalElement, closeModal } = openModal({
    title: 'Edit reservation details',
    bodyHtml: `
      <p><strong>${escapeHtml(reservation.books.title)}</strong></p>
      <div id="edit-reservation-message" aria-live="assertive"></div>
      <form id="edit-reservation-form" class="form-grid" novalidate>
        <div class="form-field"><label class="form-label" for="pickup-date-input">Planned pickup date</label>
          <input class="form-input" id="pickup-date-input" name="preferred_pickup_date" type="date"
                 value="${reservation.preferred_pickup_date || ''}" min="${getLibraryTodayDateString()}" max="${lastPickupDate}">
          <span class="form-help">You can collect it until ${formatDate(lastPickupDate)}.</span>
          <span class="form-error" data-error-for="preferred_pickup_date" hidden></span></div>
        <div class="form-field"><label class="form-label" for="reservation-note-input">Note for the library (optional)</label>
          <textarea class="form-textarea" id="reservation-note-input" name="reservation_note" maxlength="300">${escapeHtml(reservation.reservation_note || '')}</textarea>
          <span class="form-error" data-error-for="reservation_note" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="edit-reservation-form">Save changes</button>',
    onClose: () => editFormWaiter.cancel(),
  });
  const editForm = modalElement.querySelector('#edit-reservation-form');
  const editFormWaiter = createFormSubmissionWaiter(editForm);

  // The "No" arrow of "Valid Changes?" returns to this loop
  while (true) {
    // Input: Edit Reservation Details
    const reservationChanges = await editFormWaiter.nextSubmission();
    if (reservationChanges === null) return; // dialog closed → End

    // Decision: Valid Changes?
    const validationErrors = validateReservationChanges(reservationChanges, reservation);
    for (const errorElement of editForm.querySelectorAll('[data-error-for]')) {
      const message = validationErrors[errorElement.dataset.errorFor] || '';
      errorElement.textContent = message;
      errorElement.hidden = !message;
    }
    if (Object.keys(validationErrors).length > 0) {
      // No → Show Error Message → back to Edit Reservation Details
      modalElement.querySelector('#edit-reservation-message').innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Please fix the highlighted details.</p></div>`;
      refreshIcons();
      continue;
    }

    // Yes → Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Planned pickup on ${formatDate(reservationChanges.preferred_pickup_date)}${reservationChanges.reservation_note ? ' with your note' : ''}.`,
      confirmLabel: 'Yes, save',
    });
    if (!isChangeConfirmed) {
      closeModal(); // No → End
      return;
    }

    // Yes → Update Reservation Record
    try {
      await updateReservationRecord(reservation.id, reservationChanges);
      closeModal();
      // Output: Show Success Message → End
      showToast('Reservation updated.');
    } catch (updateError) {
      showToast(getErrorMessage(updateError), 'error');
    }
    openMyReservations();
    return;
  }
}

/* =====================================================================
   Flowchart 3.4 Student — Cancel Reservation
   Select Reservation → Reservation Pending?
     No  → Display Cancellation Not Allowed → End
     Yes → Confirm Cancellation?  No → End
                                  Yes → Cancel Reservation → Update Book Availability
                                        → Display Cancellation Status → End
   ===================================================================== */
async function cancelReservationFlow(reservation) {
  // Decision: Reservation Pending?
  if (!isReservationPending(reservation)) {
    // No → Display Cancellation Not Allowed → End
    showToast(`Cancellation not allowed: this reservation is already ${reservation.reservation_status}.`, 'warning');
    return;
  }

  // Yes → Decision: Confirm Cancellation?
  const isCancellationConfirmed = await confirmAction({
    title: 'Confirm cancellation?',
    message: `Cancel your reservation for "${reservation.books.title}"? The copy will go back on the shelf for others.`,
    confirmLabel: 'Cancel reservation', isDanger: true,
  });
  if (!isCancellationConfirmed) {
    return; // No → End
  }

  // Yes → Cancel Reservation → Update Book Availability (one database call)
  try {
    const cancellationResult = await cancelReservation(reservation.id);
    // Output: Display Cancellation Status → End
    showToast(`Reservation ${cancellationResult.reservation_status}. The book is available to others again.`);
  } catch (cancelError) {
    showToast(getErrorMessage(cancelError), 'error');
  }
  openMyReservations();
}

/* ---------------- Start ---------------- */
viewBorrowingHistory();
openMyReservations();

subscribeToTableChanges({
  channelName: 'my-borrowings-and-reservations',
  tableNames: ['borrowings', 'reservations'],
  onChange: () => Promise.all([viewBorrowingHistory(), openMyReservations()]),
});

// History tab (Module 3): returned / lost books and closed reservations
startHistoryTab({ loadHistoryItems: () => loadBorrowingHistory({ userId: userProfile.id }), realtimeTables: ['borrowings', 'reservations'] });

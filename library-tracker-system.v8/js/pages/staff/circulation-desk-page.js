/**
 * MODULE 3 (Staff) — Borrowing Management
 *   3.1 Staff  Create Borrowing Record
 *   3.2 Staff  View Borrowing and Reservation Records
 *   3.3 Staff  Update Borrowing Status
 *   3.4 Staff  Delete Reservation Record
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { findStudentByIdentifier, BOOK_STATUS_LABELS } from '../../core/library-records-helpers.js';
import { getLibraryIdentifierFromScan, openCameraScannerModal } from '../../core/qr-code-helpers.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  BORROWING_STATUS_OPTIONS, checkBookAvailable, createBorrowingRecord, deleteReservationRecord, getDefaultDueDate,
  retrieveBorrowingAndReservationRecords, saveBorrowingRecord, searchBookCopies, validateDueDate,
} from '../../modules/module-3-borrowing-and-reservations.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, debounce, escapeHtml, fetchLibraryPolicies, formatCurrency,
  formatDate, formatStatusLabel, getBorrowingDisplayStatus, getErrorMessage, getLibraryTodayDateString, icon, openModal,
  refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, showToast, waitForAnswerButton, setupTabs,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadBorrowingHistory } from '../../core/history-sources.js';

// Start → Open Borrowing Management
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'circulation-desk', pageTitle: 'Borrowing Management' });
const libraryPolicies = await fetchLibraryPolicies();

const selectStudentForm = document.getElementById('select-student-form');
const selectBookForm = document.getElementById('select-book-form');
const setDatesForm = document.getElementById('set-dates-form');
const selectedStudentPanel = document.getElementById('selected-student-panel');
const bookSearchResults = document.getElementById('book-search-results');
const createBorrowingMessage = document.getElementById('create-borrowing-message');

const selectStudentWaiter = createFormSubmissionWaiter(selectStudentForm);
const selectBookWaiter = createFormSubmissionWaiter(selectBookForm);
const setDatesWaiter = createFormSubmissionWaiter(setDatesForm);

function showMessage(element, message, variant) {
  element.innerHTML = message ? `<div class="notice ${variant}">${icon(variant === 'is-success' ? 'circle-check' : 'circle-alert')}<div>${message}</div></div>` : '';
  refreshIcons();
}

/* =====================================================================
   Flowchart 3.1 Staff — Create Borrowing Record
   Select Student → Select Book → Book Available?
     No  → Show Book Unavailable → back to Select Book
     Yes → Set Borrowing Date and Due Date → Create Borrowing Record
           → Update Book Availability → Show Confirmation → End
   ===================================================================== */

/** Input: Select Student (asks again until an active student is found). */
async function selectStudent() {
  while (true) {
    const formValues = await selectStudentWaiter.nextSubmission();
    if (formValues === null) return null;

    // A typed Student ID or a scanned/pasted library-card code ("LTS|LC-…") both work
    const enteredText = formValues.student_identifier.trim();
    // Input validation: nothing typed or scanned → ask for an ID instead of searching
    if (!enteredText) {
      showMessage(selectedStudentPanel, 'Enter a Student ID or scan the library card.', 'is-danger');
      continue;
    }
    const studentIdentifier = await getLibraryIdentifierFromScan(enteredText).catch(() => null);
    const student = studentIdentifier ? await findStudentByIdentifier(studentIdentifier) : null;
    if (!student) {
      showMessage(selectedStudentPanel, `No student found for <strong>${escapeHtml(enteredText.toUpperCase())}</strong>.`, 'is-danger');
      continue;
    }
    if (student.account_status !== 'active') {
      showMessage(selectedStudentPanel, `${escapeHtml(student.full_name)}'s account is ${escapeHtml(student.account_status)}.`, 'is-danger');
      continue;
    }
    return student;
  }
}

/** Input: Select Book (search, then click one copy in the results).
 *  previousSearchValues: after "Book Unavailable", the last search is shown again so another copy can be picked. */
let lastBookSearchValues = null;
async function selectBook(previousSearchValues) {
  let formValues = previousSearchValues || await selectBookWaiter.nextSubmission();
  while (true) {
    if (formValues === null) return null;
    lastBookSearchValues = formValues;

    bookSearchResults.innerHTML = renderLoadingState('Searching…');
    const bookCopies = await searchBookCopies(formValues.book_search_text);
    if (bookCopies.length === 0) {
      bookSearchResults.innerHTML = renderEmptyState({ iconName: 'search-x', title: 'No copies found', message: 'Try a barcode, title or ISBN.' });
      refreshIcons();
      formValues = await selectBookWaiter.nextSubmission();
      continue;
    }

    // Show the copies; the staff member clicks the one they are lending
    bookSearchResults.innerHTML = `<ul class="item-list">${bookCopies.map((bookCopy) => `
      <li class="item-list-row">
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(bookCopy.books.title)}</p>
          <p class="item-list-meta">${escapeHtml(bookCopy.item_barcode)} · ${escapeHtml(bookCopy.books.shelf_location || '')}</p>
        </div>
        <div class="item-list-actions">
          ${createStatusBadge(bookCopy.item_status, BOOK_STATUS_LABELS[bookCopy.item_status])}
          <button type="button" class="button button-secondary button-small" data-answer="${bookCopy.id}">Select</button>
        </div>
      </li>`).join('')}</ul>`;
    refreshIcons();

    // Wait for a click on "Select" — or a new search, which runs this step again with the new words
    const clickOrNewSearch = await Promise.race([
      waitForAnswerButton(bookSearchResults).then((selectedCopyId) => ({ selectedCopyId })),
      selectBookWaiter.nextSubmission().then((newSearchValues) => ({ newSearchValues })),
    ]);
    if ('newSearchValues' in clickOrNewSearch) {
      formValues = clickOrNewSearch.newSearchValues;
      continue;
    }
    selectBookWaiter.cancelPendingSubmission(); // stop listening for searches
    return bookCopies.find((bookCopy) => bookCopy.id === clickOrNewSearch.selectedCopyId);
  }
}

/** Output + Input: Set Borrowing Date and Due Date (asks again until the due date is valid). */
async function setBorrowingDateAndDueDate() {
  document.getElementById('borrowing-date-input').value = getLibraryTodayDateString();
  document.getElementById('due-date-input').value = getDefaultDueDate(libraryPolicies);
  document.getElementById('due-date-input').min = getLibraryTodayDateString(1);
  setDatesForm.hidden = false;

  while (true) {
    const formValues = await setDatesWaiter.nextSubmission();
    if (formValues === null) return null;
    const dueDateError = validateDueDate(formValues.due_date);
    const dueDateErrorElement = setDatesForm.querySelector('[data-error-for="due_date"]');
    dueDateErrorElement.textContent = dueDateError;
    dueDateErrorElement.hidden = !dueDateError;
    if (!dueDateError) return formValues.due_date;
  }
}

/** Lock a step's form once it is done (Start over unlocks everything). */
function setFormLocked(formElement, isLocked) {
  formElement.querySelectorAll('input, button').forEach((formControl) => { formControl.disabled = isLocked; });
}

function resetCreateBorrowingForm() {
  setFormLocked(selectStudentForm, false);
  setFormLocked(selectBookForm, false);
  selectStudentForm.reset();
  selectBookForm.reset();
  selectedStudentPanel.innerHTML = '';
  bookSearchResults.innerHTML = '';
  document.getElementById('select-book-step').hidden = true;
  setDatesForm.hidden = true;
}

async function createBorrowingRecordFlow() {
  resetCreateBorrowingForm();

  // Input: Select Student
  const student = await selectStudent();
  if (!student) return;
  setFormLocked(selectStudentForm, true);
  showMessage(selectedStudentPanel, `<p><strong>${escapeHtml(student.full_name)}</strong> (${escapeHtml(student.library_identifier)})</p>
    ${Number(student.outstanding_fine_balance) > 0 ? `<p>Outstanding fines: ${formatCurrency(student.outstanding_fine_balance)}</p>` : ''}`, 'is-success');
  document.getElementById('select-book-step').hidden = false;
  document.getElementById('book-search-input').focus();

  // Input: Select Book — the "No" arrow of "Book Available?" comes back to this loop
  let selectedBookCopy = null;
  lastBookSearchValues = null;
  while (true) {
    selectedBookCopy = await selectBook(lastBookSearchValues);
    if (!selectedBookCopy) return;

    // Decision: Book Available?
    const bookAvailability = await checkBookAvailable(selectedBookCopy, student);
    if (bookAvailability.isAvailable) {
      break; // Yes
    }
    // No → Show Book Unavailable → back to Select Book
    showMessage(createBorrowingMessage, `<p><strong>Book unavailable.</strong> ${escapeHtml(selectedBookCopy.item_barcode)}: ${escapeHtml(bookAvailability.reason)} Please select another book.</p>`, 'is-danger');
  }
  showMessage(createBorrowingMessage, '', '');
  setFormLocked(selectBookForm, true);
  document.getElementById('selected-book-summary').textContent =
    `${selectedBookCopy.books.title} — copy ${selectedBookCopy.item_barcode}, for ${student.full_name}`;

  // Yes → Set Borrowing Date and Due Date
  const dueDate = await setBorrowingDateAndDueDate();
  if (!dueDate) return;

  // Create Borrowing Record → Update Book Availability (one database call does both safely)
  const createButton = document.getElementById('create-borrowing-button');
  setButtonLoading(createButton, true, 'Creating…');
  try {
    const borrowingRecord = await createBorrowingRecord(selectedBookCopy.item_barcode, student.library_identifier, dueDate);

    // Output: Show Confirmation → End
    resetCreateBorrowingForm();
    showMessage(createBorrowingMessage, `<p><strong>Borrowing recorded.</strong> ${escapeHtml(borrowingRecord.item_barcode)} lent to
      ${escapeHtml(borrowingRecord.student_name)} on ${formatDate(borrowingRecord.borrowed_at)}, due ${formatDate(borrowingRecord.due_date)}.</p>`, 'is-success');
    showToast('Borrowing record created.');
  } catch (createError) {
    // The database re-checks availability and the borrowing limit
    showMessage(createBorrowingMessage, `<p>${escapeHtml(getErrorMessage(createError))}</p>`, 'is-danger');
    showToast('The borrowing record was not created.', 'error');
  } finally {
    setButtonLoading(createButton, false);
  }
  loadBorrowingAndReservationRecords();
}

/** Keep the flow running: after it ends (or "Start over"), a new run begins. */
async function keepCreateBorrowingFlowRunning() {
  while (true) {
    try {
      await createBorrowingRecordFlow();
    } catch (flowError) {
      showToast(getErrorMessage(flowError), 'error');
    }
    // After a confirmation, keep the message on screen while the next run starts
  }
}

document.getElementById('start-over-button').addEventListener('click', () => {
  // End the current waits; the flow returns and starts again from "Select Student"
  selectStudentWaiter.cancelPendingSubmission();
  selectBookWaiter.cancelPendingSubmission();
  setDatesWaiter.cancelPendingSubmission();
  showMessage(createBorrowingMessage, '', '');
});

// Camera helpers for the two "Select" inputs
document.getElementById('scan-student-button').addEventListener('click', () => {
  openCameraScannerModal({
    title: 'Scan library card',
    onResult: async (scannedText) => {
      // The card QR holds the card code ("LTS|LC-…"), not the Student ID, so look up whose card it is first
      const studentIdentifier = await getLibraryIdentifierFromScan(scannedText).catch(() => null);
      if (!studentIdentifier) return showToast('No account is linked to this library card. Type the Student ID instead.', 'error');
      document.getElementById('student-identifier-input').value = studentIdentifier;
      selectStudentForm.requestSubmit();
    },
  });
});
document.getElementById('scan-book-button').addEventListener('click', () => {
  openCameraScannerModal({
    title: 'Scan book barcode',
    onResult: (scannedText) => {
      document.getElementById('book-search-input').value = scannedText.trim().toUpperCase();
      selectBookForm.requestSubmit();
    },
  });
});

/* =====================================================================
   Flowchart 3.2 Staff — View Borrowing and Reservation Records
   Retrieve Borrowing and Reservation Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Student, Book, Due Date and Status → End
   ===================================================================== */
let allRecords = [];
const recordsContainer = document.getElementById('records-container');

async function loadBorrowingAndReservationRecords() {
  recordsContainer.innerHTML = renderLoadingState();
  try {
    // Retrieve Borrowing and Reservation Records
    allRecords = await retrieveBorrowingAndReservationRecords();
  } catch (loadError) {
    recordsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load records', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }
  displayRecords();
}

function displayRecords() {
  // Apply the filters chosen above the table
  const searchText = document.getElementById('records-search-input').value.trim().toLowerCase();
  const typeFilter = document.getElementById('record-type-filter').value;
  const statusFilter = document.getElementById('record-status-filter').value;
  const shownRecords = [];
  for (const record of allRecords) {
    if (typeFilter && record.recordType !== typeFilter) continue;
    if (statusFilter === 'active' && record.status !== 'borrowed' && record.status !== 'pending') continue;
    const searchableText = `${record.studentName} ${record.studentIdentifier} ${record.bookTitle} ${record.itemBarcode}`.toLowerCase();
    if (searchText && !searchableText.includes(searchText)) continue;
    shownRecords.push(record);
  }

  // Decision: Records Found?
  if (shownRecords.length === 0) {
    // No → Display No Records Found
    recordsContainer.innerHTML = renderEmptyState({ iconName: 'inbox', title: 'No records found' });
    refreshIcons();
    return;
  }

  // Yes → Display Student, Book, Due Date and Status
  recordsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Borrowing and reservation records</caption>
      <thead><tr><th>Type</th><th>Student</th><th>Book</th><th>Due date</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${shownRecords.map((record) => {
        const isBorrowing = record.recordType === 'borrowing';
        const displayStatus = isBorrowing ? getBorrowingDisplayStatus(record.originalRecord) : record.status;
        let actionButton = '';
        if (isBorrowing && record.status === 'borrowed') {
          actionButton = `<button class="button button-secondary button-small" data-update-borrowing="${record.id}">${icon('pencil')} Update status</button>`;
        }
        if (!isBorrowing) {
          actionButton = `<button class="button button-ghost button-small" data-delete-reservation="${record.id}">${icon('trash-2')} Delete</button>`;
        }
        return `
        <tr>
          <td data-label="Type">${isBorrowing ? 'Borrowing' : 'Reservation'}</td>
          <td data-label="Student"><span class="table-primary-text">${escapeHtml(record.studentName)}</span><br><small>${escapeHtml(record.studentIdentifier)}</small></td>
          <td data-label="Book">${escapeHtml(record.bookTitle)}<br><small>${escapeHtml(record.itemBarcode)}</small></td>
          <td data-label="Due date">${formatDate(record.dueDate)}${isBorrowing ? '' : '<br><small>pickup by</small>'}</td>
          <td data-label="Status">${createStatusBadge(displayStatus)}</td>
          <td class="table-actions">${actionButton}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

recordsContainer.addEventListener('click', (event) => {
  const updateButton = event.target.closest('[data-update-borrowing]');
  const deleteButton = event.target.closest('[data-delete-reservation]');
  if (updateButton) updateBorrowingStatusFlow(allRecords.find((record) => record.id === updateButton.dataset.updateBorrowing));
  if (deleteButton) deleteReservationRecordFlow(allRecords.find((record) => record.id === deleteButton.dataset.deleteReservation));
});

/* =====================================================================
   Flowchart 3.3 Staff — Update Borrowing Status
   Select Borrowing Record → Update Borrowing Status → Confirm Changes?
     No  → End
     Yes → Save Borrowing Record → Book Returned?
             Yes → Update Book Availability → Show Success Message → End
             No  → Show Success Message → End
   ===================================================================== */
function updateBorrowingStatusFlow(borrowingRecord) {
  // Input: Update Borrowing Status (status + due date while still borrowed)
  const { modalElement, closeModal } = openModal({
    title: 'Update borrowing status',
    bodyHtml: `
      <p><strong>${escapeHtml(borrowingRecord.bookTitle)}</strong> (${escapeHtml(borrowingRecord.itemBarcode)})<br>
        ${escapeHtml(borrowingRecord.studentName)} · due ${formatDate(borrowingRecord.dueDate)}</p>
      <form id="update-status-form" class="form-grid">
        <div class="form-field"><label class="form-label" for="new-status-select">New status</label>
          <select class="form-select" id="new-status-select" name="borrowing_status">
            ${BORROWING_STATUS_OPTIONS.map((statusOption) => `<option value="${statusOption}">${formatStatusLabel(statusOption)}</option>`).join('')}
          </select></div>
        <div class="form-field" id="new-due-date-field"><label class="form-label" for="new-due-date-input">Due date</label>
          <input class="form-input" id="new-due-date-input" name="due_date" type="date" value="${borrowingRecord.dueDate}"></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Cancel</button><button class="button button-primary" id="save-status-button">Save</button>',
  });
  const statusSelect = modalElement.querySelector('#new-status-select');
  statusSelect.addEventListener('change', () => {
    modalElement.querySelector('#new-due-date-field').hidden = statusSelect.value !== 'borrowed';
  });

  modalElement.querySelector('#save-status-button').addEventListener('click', async (event) => {
    const saveButton = event.currentTarget;
    const newBorrowingStatus = statusSelect.value;
    const newDueDate = modalElement.querySelector('#new-due-date-input').value;

    // Decision: Confirm Changes?
    const isChangeConfirmed = await confirmAction({
      title: 'Confirm changes?',
      message: `Set this borrowing to "${formatStatusLabel(newBorrowingStatus)}"${newBorrowingStatus === 'borrowed' ? ` with due date ${formatDate(newDueDate)}` : ''}?`,
      confirmLabel: 'Yes, save',
    });
    if (!isChangeConfirmed) {
      // No → End
      closeModal();
      return;
    }

    // Yes → Save Borrowing Record
    setButtonLoading(saveButton, true, 'Saving…');
    try {
      const saveResult = await saveBorrowingRecord(borrowingRecord.id, newBorrowingStatus, newDueDate);
      closeModal();

      // Decision: Book Returned?
      if (saveResult.is_book_returned) {
        // Yes → Update Book Availability (done by the database) → Show Success Message
        let successMessage = `${borrowingRecord.itemBarcode} returned and is available again.`;
        if (Number(saveResult.overdue_fine_amount) > 0) {
          successMessage += ` ${saveResult.days_late} day(s) late — an overdue fine of ${formatCurrency(saveResult.overdue_fine_amount)} was added.`;
        }
        showToast(successMessage);
      } else {
        // No → Show Success Message
        showToast(`Borrowing status saved as "${formatStatusLabel(saveResult.borrowing_status)}".`);
      }
    } catch (saveError) {
      setButtonLoading(saveButton, false);
      showToast(getErrorMessage(saveError), 'error');
    }
    loadBorrowingAndReservationRecords();
  });
}

/* =====================================================================
   Flowchart 3.4 Staff — Delete Reservation Record
   Select Reservation Record → Confirm Deletion?
     No  → End
     Yes → Delete Reservation Record → Update Book Availability → Show Success Message → End
   ===================================================================== */
async function deleteReservationRecordFlow(reservationRecord) {
  // Decision: Confirm Deletion?
  const isDeletionConfirmed = await confirmAction({
    title: 'Confirm deletion?',
    message: `Delete ${reservationRecord.studentName}'s reservation for "${reservationRecord.bookTitle}"? A copy on hold goes back on the shelf.`,
    confirmLabel: 'Delete', isDanger: true,
  });
  if (!isDeletionConfirmed) {
    return; // No → End
  }

  // Yes → Delete Reservation Record → Update Book Availability
  try {
    await deleteReservationRecord(reservationRecord.id);
    // Output: Show Success Message
    showToast('Reservation deleted.');
  } catch (deleteError) {
    showToast(getErrorMessage(deleteError), 'error');
  }
  loadBorrowingAndReservationRecords();
}

/* ---------------- Start ---------------- */
document.getElementById('records-search-input').addEventListener('input', debounce(displayRecords));
document.getElementById('record-type-filter').addEventListener('change', displayRecords);
document.getElementById('record-status-filter').addEventListener('change', displayRecords);

const prefilledStudentIdentifier = new URLSearchParams(window.location.search).get('student');
loadBorrowingAndReservationRecords();
keepCreateBorrowingFlowRunning();
if (prefilledStudentIdentifier) {
  document.getElementById('student-identifier-input').value = prefilledStudentIdentifier;
  selectStudentForm.requestSubmit();
}

// Real-time: re-fetch when any borrowing, reservation or copy changes
subscribeToTableChanges({
  channelName: 'borrowing-management',
  tableNames: ['borrowings', 'reservations', 'book_items'],
  onChange: loadBorrowingAndReservationRecords,
});

// History tab (Module 3): every returned / lost book and closed reservation
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadBorrowingHistory(), realtimeTables: ['borrowings', 'reservations'], showPerson: true });

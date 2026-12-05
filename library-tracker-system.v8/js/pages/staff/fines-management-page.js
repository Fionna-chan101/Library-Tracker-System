/**
 * MODULE 4 (Staff) — Fine Management
 *   4.1 Staff  Create Fine Record
 *   4.2 Staff  View Fine and Payment Records
 *   4.3 Staff  Edit Fine Amount or Payment Status (this is where payment requests are approved)
 *   4.4 Staff  Delete Fine Record
 *   4.5 Staff  Generate Fine Report
 *   Student Fine Report: review the issues students reported on their fines (Resolve / Reject with a reply)
 * Also kept: the automatic overdue fine calculator and the library rules (configurable daily rate).
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { findStudentByIdentifier } from '../../core/library-records-helpers.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FINE_REPORT_REASONS, FINE_REPORT_STATUS_LABELS, FINE_STATUS_OPTIONS, FINE_TYPE_LABELS, PAYMENT_METHOD_LABELS, answerFineReport,
  calculateFineReport, retrieveAllFineReports, createFineRecord, deleteFineRecord,
  findPendingPaymentRequest, getFinePaymentStatus, retrieveAllFineAndPaymentRecords, retrieveFineAndPaymentRecords,
  retrieveStudentBorrowingRecords, updateFineRecord, updateOutstandingBalance, validateFineChanges, validatePenaltyDetails,
} from '../../modules/module-4-fines-and-payments.js';
import {
  calculateOverdueFine, confirmAction, createFormSubmissionWaiter, createStatusBadge, debounce, escapeHtml, fetchLibraryPolicies,
  formatCurrency, formatDate, formatDateTime, formatStatusLabel, getErrorMessage, getFormValues, getLibraryTodayDateString, icon,
  openModal, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadFineHistory } from '../../core/history-sources.js';

// Start → Open Fine Management
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'fines-management', pageTitle: 'Fine Management' });
let libraryPolicies = await fetchLibraryPolicies();
const currencyCode = libraryPolicies.currency_code;
const { selectTab } = setupTabs(document.getElementById('fine-management-tabs'));
if (window.location.hash === '#report') selectTab(document.getElementById('report-tab'));

const fineSearchInput = document.getElementById('fine-search-input');
fineSearchInput.value = new URLSearchParams(window.location.search).get('student') || '';

let allFines = [];
let allPaymentRequests = [];

/** Show a validation message under each field that has data-error-for="<name>". */
function showFieldErrors(formElement, validationErrors) {
  for (const errorElement of formElement.querySelectorAll('[data-error-for]')) {
    const message = validationErrors[errorElement.dataset.errorFor] || '';
    errorElement.textContent = message;
    errorElement.hidden = !message;
  }
}

function showModalMessage(modalElement, message, variant = 'is-danger') {
  modalElement.querySelector('.modal-message').innerHTML = message
    ? `<div class="notice ${variant}" style="margin-bottom:1rem">${icon('circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
  refreshIcons();
}

/* =====================================================================
   Flowchart 4.2 Staff — View Fine and Payment Records
   Open Fine Management → Retrieve Fine and Payment Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Student, Fine Amount and Payment Status → End
   ===================================================================== */
const finesContainer = document.getElementById('fines-container');

async function viewFineAndPaymentRecords() {
  finesContainer.innerHTML = renderLoadingState();

  // Retrieve Fine and Payment Records
  try {
    const fineAndPaymentRecords = await retrieveFineAndPaymentRecords();
    allFines = fineAndPaymentRecords.fines;
    allPaymentRequests = fineAndPaymentRecords.paymentRequests;
  } catch (loadError) {
    finesContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load fines', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }

  let pendingRequestCount = 0;
  for (const paymentRequest of allPaymentRequests) {
    if (paymentRequest.request_status === 'pending') pendingRequestCount += 1;
  }
  document.getElementById('pending-requests-count').textContent = pendingRequestCount;
  displayFineRecords();
}

function displayFineRecords() {
  // Filters above the table
  const searchText = fineSearchInput.value.trim().toLowerCase();
  const paymentStatusFilter = document.getElementById('payment-status-filter').value;
  const shownFines = [];
  for (const fine of allFines) {
    const paymentStatus = getFinePaymentStatus(fine, allPaymentRequests);
    if (paymentStatusFilter && paymentStatus !== paymentStatusFilter) continue;
    const studentText = `${fine.profiles.full_name} ${fine.profiles.library_identifier}`.toLowerCase();
    if (searchText && !studentText.includes(searchText)) continue;
    shownFines.push(fine);
  }

  // Decision: Records Found?
  if (shownFines.length === 0) {
    // No → Display No Records Found
    finesContainer.innerHTML = renderEmptyState({ iconName: 'receipt', title: 'No records found' });
    refreshIcons();
    return;
  }

  // Yes → Display Student, Fine Amount and Payment Status
  finesContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Fine and payment records</caption>
      <thead><tr><th>Student</th><th>Fine</th><th>Fine amount</th><th>Payment status</th><th>Outstanding balance</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${shownFines.map((fine) => {
        const paymentStatus = getFinePaymentStatus(fine, allPaymentRequests);
        const bookTitle = fine.borrowings?.book_items?.books?.title;
        return `
        <tr>
          <td data-label="Student"><span class="table-primary-text">${escapeHtml(fine.profiles.full_name)}</span><br><small>${escapeHtml(fine.profiles.library_identifier)}</small></td>
          <td data-label="Fine">${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)}${bookTitle ? ` · ${escapeHtml(bookTitle)}` : ''}<br><small>${escapeHtml(fine.fine_reason || '')} · ${formatDate(fine.issued_at)}</small></td>
          <td data-label="Fine amount"><strong>${formatCurrency(fine.fine_amount, currencyCode)}</strong></td>
          <td data-label="Payment status">${createStatusBadge(paymentStatus, paymentStatus === 'pending' ? 'Payment pending' : null)}</td>
          <td data-label="Outstanding balance">${formatCurrency(fine.profiles.outstanding_fine_balance, currencyCode)}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-edit-fine="${fine.id}">${icon('pencil')} Edit</button>
            <button class="button button-ghost button-small" data-delete-fine="${fine.id}" aria-label="Delete fine">${icon('trash-2')}</button>
          </td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

// Input: Select Fine Record
finesContainer.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-fine]');
  const deleteButton = event.target.closest('[data-delete-fine]');
  if (editButton) editFineRecordFlow(allFines.find((fine) => fine.id === editButton.dataset.editFine));
  if (deleteButton) deleteFineRecordFlow(allFines.find((fine) => fine.id === deleteButton.dataset.deleteFine));
});

/* =====================================================================
   Student Fine Report (Staff) — Open Student fine reports → Records Found?
     No  → Display No Reports → End
     Yes → Display Student, Fine and Reason → Select Report → Set Resolved / Rejected + Reply → Save → End
   (To change the fine itself, "Edit fine" opens the normal flowchart 4.3 edit.)
   ===================================================================== */
const fineReportsContainer = document.getElementById('fine-reports-container');
let allFineReports = [];

async function viewStudentFineReports() {
  fineReportsContainer.innerHTML = renderLoadingState();
  try {
    allFineReports = await retrieveAllFineReports();
  } catch (loadError) {
    fineReportsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load fine reports', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }
  document.getElementById('pending-fine-reports-count').textContent = allFineReports.filter((fineReport) => fineReport.report_status === 'pending').length;
  displayStudentFineReports();
}

function displayStudentFineReports() {
  const statusFilter = document.getElementById('fine-report-status-filter').value;
  const shownReports = allFineReports.filter((fineReport) => !statusFilter || fineReport.report_status === statusFilter);
  if (shownReports.length === 0) {
    fineReportsContainer.innerHTML = renderEmptyState({ iconName: 'flag', title: 'No fine reports in this view' });
    refreshIcons();
    return;
  }
  fineReportsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Student fine reports</caption>
      <thead><tr><th>Student</th><th>Fine</th><th>Reason</th><th>Sent</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${shownReports.map((fineReport) => `
        <tr>
          <td data-label="Student"><span class="table-primary-text">${escapeHtml(fineReport.profiles?.full_name || '—')}</span><br><small>${escapeHtml(fineReport.profiles?.library_identifier || '')}</small></td>
          <td data-label="Fine">${fineReport.fines ? `${escapeHtml(FINE_TYPE_LABELS[fineReport.fines.fine_type] || fineReport.fines.fine_type)} · <strong>${formatCurrency(fineReport.fines.fine_amount, currencyCode)}</strong><br><small>${escapeHtml(formatStatusLabel(fineReport.fines.fine_status))} · ${formatDate(fineReport.fines.issued_at)}</small>` : '—'}</td>
          <td data-label="Reason"><strong>${escapeHtml(FINE_REPORT_REASONS[fineReport.report_reason])}</strong><br><small>${escapeHtml(fineReport.report_description)}</small></td>
          <td data-label="Sent">${formatDateTime(fineReport.created_at)}</td>
          <td data-label="Status">${createStatusBadge(fineReport.report_status, FINE_REPORT_STATUS_LABELS[fineReport.report_status])}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-answer-fine-report="${fineReport.id}">${icon('message-square-reply')} Respond</button>
            ${allFines.some((fine) => fine.id === fineReport.fine_id) ? `<button class="button button-ghost button-small" data-edit-reported-fine="${fineReport.fine_id}">${icon('pencil')} Edit fine</button>` : ''}
          </td>
        </tr>`).join('')}</tbody>
    </table>`;
  refreshIcons();
}

function answerFineReportFlow(fineReport) {
  const { modalElement, closeModal } = openModal({
    title: 'Respond to fine report',
    bodyHtml: `
      <p class="text-muted"><strong>${escapeHtml(fineReport.profiles?.full_name || '')}</strong>: ${escapeHtml(FINE_REPORT_REASONS[fineReport.report_reason])} — ${escapeHtml(fineReport.report_description)}</p>
      <form id="answer-fine-report-form" class="form-grid" novalidate>
        <div class="form-field"><label class="form-label" for="fine-report-status-select">Status</label>
          <select class="form-select" id="fine-report-status-select" name="report_status">
            ${Object.entries(FINE_REPORT_STATUS_LABELS).map(([statusKey, statusLabel]) => `<option value="${statusKey}" ${statusKey === fineReport.report_status ? 'selected' : ''}>${statusLabel}</option>`).join('')}
          </select></div>
        <div class="form-field"><label class="form-label" for="fine-report-reply-input">Reply to the student</label>
          <textarea class="form-textarea" id="fine-report-reply-input" name="staff_response" maxlength="500" placeholder="e.g. Checked the return log — the fine has been waived.">${escapeHtml(fineReport.staff_response || '')}</textarea>
          <span class="form-error" data-error-for="staff_response" hidden></span></div>
      </form>
      <p class="form-help">To change the amount or waive the fine, use "Edit fine" as well.</p>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="answer-fine-report-form" id="save-fine-report-button">Save</button>`,
  });
  modalElement.querySelector('#answer-fine-report-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const reportStatus = event.target.querySelector('[name="report_status"]').value;
    const staffResponse = event.target.querySelector('[name="staff_response"]').value.trim();
    // Validation: a Resolved / Rejected report needs a reply so the student knows why
    const replyError = reportStatus !== 'pending' && staffResponse.length < 5 ? 'Write a reply to the student (at least 5 characters).' : '';
    showFieldErrors(event.target, { staff_response: replyError });
    if (replyError) return;

    const saveButton = modalElement.querySelector('#save-fine-report-button');
    setButtonLoading(saveButton, true, 'Saving…');
    try {
      await answerFineReport(fineReport.id, reportStatus, staffResponse);
    } catch (saveError) {
      setButtonLoading(saveButton, false);
      showToast(getErrorMessage(saveError), 'error');
      return;
    }
    closeModal();
    showToast(`Fine report marked ${FINE_REPORT_STATUS_LABELS[reportStatus]}.`);
    viewStudentFineReports();
  });
}

fineReportsContainer.addEventListener('click', (event) => {
  const answerButton = event.target.closest('[data-answer-fine-report]');
  const editFineButton = event.target.closest('[data-edit-reported-fine]');
  if (answerButton) answerFineReportFlow(allFineReports.find((fineReport) => fineReport.id === answerButton.dataset.answerFineReport));
  if (editFineButton) editFineRecordFlow(allFines.find((fine) => fine.id === editFineButton.dataset.editReportedFine));
});
document.getElementById('fine-report-status-filter').addEventListener('change', displayStudentFineReports);

/* =====================================================================
   Flowchart 4.1 Staff — Create Fine Record
   Select Student → Select Borrowing Record → Enter Penalty Details and Fine Amount → Valid Details?
     No  → Show Error Message → back to Enter Penalty Details and Fine Amount
     Yes → Create Fine Record → Update Outstanding Balance → Show Success Message → End
   ===================================================================== */
async function createFineRecordFlow() {
  const { modalElement, closeModal } = openModal({
    title: 'Create fine',
    isWide: true,
    bodyHtml: `
      <div class="modal-message" aria-live="assertive"></div>
      <form id="fine-student-form" class="form-field" novalidate>
        <label class="form-label" for="fine-student-input">1. Select student (Student ID)</label>
        <div class="input-with-button">
          <input class="form-input" id="fine-student-input" name="student_identifier" placeholder="S2026001" autocapitalize="characters" autocomplete="off">
          <button class="button button-secondary" type="submit">Select</button>
        </div>
      </form>
      <form id="penalty-details-form" class="form-grid has-two-columns" hidden novalidate style="margin-top:1rem">
        <p class="form-field spans-full" id="selected-fine-student" style="margin:0"></p>
        <div class="form-field spans-full"><label class="form-label" for="fine-borrowing-select">2. Select borrowing record</label>
          <select class="form-select" id="fine-borrowing-select" name="borrowing_id"></select>
          <span class="form-error" data-error-for="borrowing_id" hidden></span></div>
        <div class="form-field"><label class="form-label" for="fine-type-select">3. Penalty type</label>
          <select class="form-select" id="fine-type-select" name="fine_type">
            <option value="">Choose…</option>
            ${Object.entries(FINE_TYPE_LABELS).map(([fineType, label]) => `<option value="${fineType}">${label}</option>`).join('')}
          </select><span class="form-error" data-error-for="fine_type" hidden></span></div>
        <div class="form-field"><label class="form-label" for="fine-amount-input">Fine amount (${currencyCode})</label>
          <input class="form-input" id="fine-amount-input" name="fine_amount" inputmode="decimal" placeholder="10.00">
          <span class="form-error" data-error-for="fine_amount" hidden></span></div>
        <div class="form-field spans-full"><label class="form-label" for="fine-reason-input">Penalty details</label>
          <textarea class="form-textarea" id="fine-reason-input" name="fine_reason" placeholder="e.g. Water damage to the cover and pages 10–40"></textarea>
          <span class="form-error" data-error-for="fine_reason" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="penalty-details-form" id="save-fine-button" hidden>Create fine</button>',
    onClose: () => { studentFormWaiter.cancel(); penaltyFormWaiter.cancel(); },
  });
  const studentForm = modalElement.querySelector('#fine-student-form');
  const penaltyForm = modalElement.querySelector('#penalty-details-form');
  const studentFormWaiter = createFormSubmissionWaiter(studentForm);
  const penaltyFormWaiter = createFormSubmissionWaiter(penaltyForm);

  // Input: Select Student — and Select Borrowing Record (a fine needs one of the student's borrowings)
  let student = null;
  let borrowingRecords = [];
  while (true) {
    const studentFormValues = await studentFormWaiter.nextSubmission();
    if (studentFormValues === null) return;
    student = await findStudentByIdentifier(studentFormValues.student_identifier);
    if (!student) {
      showModalMessage(modalElement, `No student found with ID ${studentFormValues.student_identifier.toUpperCase()}.`);
      continue;
    }
    borrowingRecords = await retrieveStudentBorrowingRecords(student.id);
    if (borrowingRecords.length === 0) {
      showModalMessage(modalElement, `${student.full_name} has no borrowing records, so there is nothing to fine. Select another student.`);
      continue;
    }
    break;
  }
  showModalMessage(modalElement, '');
  modalElement.querySelector('#selected-fine-student').innerHTML =
    `Student: <strong>${escapeHtml(student.full_name)}</strong> (${escapeHtml(student.library_identifier)}) · outstanding ${formatCurrency(student.outstanding_fine_balance, currencyCode)}`;
  modalElement.querySelector('#fine-borrowing-select').innerHTML = '<option value="">Choose…</option>' + borrowingRecords.map((borrowing) =>
    `<option value="${borrowing.id}">${escapeHtml(borrowing.book_items.books.title)} (${escapeHtml(borrowing.book_items.item_barcode)}) · borrowed ${formatDate(borrowing.borrowed_at)} · ${formatStatusLabel(borrowing.borrowing_status)}</option>`).join('');
  studentForm.querySelectorAll('input, button').forEach((formControl) => { formControl.disabled = true; });
  penaltyForm.hidden = false;
  modalElement.querySelector('#save-fine-button').hidden = false;

  // The "No" arrow of "Valid Details?" returns to this loop
  while (true) {
    // Input: Enter Penalty Details and Fine Amount
    const penaltyDetails = await penaltyFormWaiter.nextSubmission();
    if (penaltyDetails === null) return;

    // Decision: Valid Details?
    const validationErrors = validatePenaltyDetails(penaltyDetails);
    showFieldErrors(penaltyForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Show Error Message → back to Enter Penalty Details and Fine Amount
      showModalMessage(modalElement, 'Please fix the highlighted details.');
      continue;
    }

    const saveButton = modalElement.querySelector('#save-fine-button');
    setButtonLoading(saveButton, true, 'Creating…');
    try {
      // Yes → Create Fine Record
      await createFineRecord(student.id, penaltyDetails);
      // Update Outstanding Balance
      const newOutstandingBalance = await updateOutstandingBalance(student.id);
      closeModal();
      // Output: Show Success Message → End
      showToast(`Fine of ${formatCurrency(penaltyDetails.fine_amount, currencyCode)} created. ${student.full_name}'s outstanding balance is now ${formatCurrency(newOutstandingBalance, currencyCode)}.`);
      viewFineAndPaymentRecords();
      return;
    } catch (createError) {
      setButtonLoading(saveButton, false);
      showModalMessage(modalElement, getErrorMessage(createError));
    }
  }
}
document.getElementById('create-fine-button').addEventListener('click', createFineRecordFlow);

/* =====================================================================
   Flowchart 4.3 Staff — Edit Fine Amount or Payment Status
   Select Fine Record → Edit Fine Amount or Payment Status → Valid Changes?
     No  → Show Error Message → back to Edit Fine Amount or Payment Status
     Yes → Update Fine Record → Update Outstanding Balance → Show Success Message → End
   Setting the status to Paid approves the student's pending payment request; Waived rejects it.
   ===================================================================== */
async function editFineRecordFlow(fine) {
  const pendingPaymentRequest = findPendingPaymentRequest(allPaymentRequests, fine.id);
  const { modalElement, closeModal } = openModal({
    title: 'Edit fine',
    bodyHtml: `
      <div class="modal-message" aria-live="assertive"></div>
      <p><strong>${escapeHtml(fine.profiles.full_name)}</strong> (${escapeHtml(fine.profiles.library_identifier)})<br>
        ${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)} — ${escapeHtml(fine.fine_reason || '')}</p>
      ${pendingPaymentRequest ? `
        <div class="notice" style="margin-bottom:1rem">${icon('hourglass')}<div>
          <p><strong>Payment request pending:</strong> ${formatCurrency(pendingPaymentRequest.payment_amount, currencyCode)} by ${escapeHtml(PAYMENT_METHOD_LABELS[pendingPaymentRequest.payment_method])}</p>
          <p>Reference <strong>${escapeHtml(pendingPaymentRequest.payment_reference)}</strong>, paid ${formatDate(pendingPaymentRequest.payment_date)}, sent ${formatDateTime(pendingPaymentRequest.created_at)}.</p>
          <p>Check the payment, then set the status to <strong>Paid</strong> to approve it (or <strong>Waived</strong>).</p></div></div>` : ''}
      <form id="edit-fine-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field"><label class="form-label" for="edit-fine-amount">Fine amount (${currencyCode})</label>
          <input class="form-input" id="edit-fine-amount" name="fine_amount" inputmode="decimal" value="${Number(fine.fine_amount).toFixed(2)}">
          <span class="form-error" data-error-for="fine_amount" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-fine-status">Payment status</label>
          <select class="form-select" id="edit-fine-status" name="fine_status">
            ${FINE_STATUS_OPTIONS.map((fineStatus) => `<option value="${fineStatus}" ${fine.fine_status === fineStatus ? 'selected' : ''}>${formatStatusLabel(fineStatus)}</option>`).join('')}
          </select><span class="form-error" data-error-for="fine_status" hidden></span></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Close</button><button class="button button-primary" type="submit" form="edit-fine-form" id="update-fine-button">Save changes</button>',
    onClose: () => editFormWaiter.cancel(),
  });
  const editForm = modalElement.querySelector('#edit-fine-form');
  const editFormWaiter = createFormSubmissionWaiter(editForm);

  // The "No" arrow of "Valid Changes?" returns to this loop
  while (true) {
    // Input: Edit Fine Amount or Payment Status
    const fineChanges = await editFormWaiter.nextSubmission();
    if (fineChanges === null) return;

    // Decision: Valid Changes?
    const validationErrors = validateFineChanges(fineChanges, fine, pendingPaymentRequest);
    showFieldErrors(editForm, validationErrors);
    if (Object.keys(validationErrors).length > 0) {
      // No → Show Error Message → back to Edit Fine Amount or Payment Status
      showModalMessage(modalElement, 'Please fix the highlighted changes.');
      continue;
    }

    const updateButton = modalElement.querySelector('#update-fine-button');
    setButtonLoading(updateButton, true, 'Saving…');
    try {
      // Yes → Update Fine Record
      await updateFineRecord(fine.id, fineChanges);
      // Update Outstanding Balance
      const newOutstandingBalance = await updateOutstandingBalance(fine.user_id);
      closeModal();
      // Output: Show Success Message → End
      let successMessage = `Fine updated (${formatStatusLabel(fineChanges.fine_status)}).`;
      if (pendingPaymentRequest && fineChanges.fine_status === 'paid') successMessage += ' The payment request was approved.';
      if (pendingPaymentRequest && fineChanges.fine_status === 'waived') successMessage += ' The payment request was rejected.';
      showToast(`${successMessage} Outstanding balance: ${formatCurrency(newOutstandingBalance, currencyCode)}.`);
      viewFineAndPaymentRecords();
      return;
    } catch (updateError) {
      setButtonLoading(updateButton, false);
      showModalMessage(modalElement, getErrorMessage(updateError));
    }
  }
}

/* =====================================================================
   Flowchart 4.4 Staff — Delete Fine Record
   Select Fine Record → Confirm Deletion?
     No  → End
     Yes → Delete Fine Record → Update Outstanding Balance → Show Success Message → End
   ===================================================================== */
async function deleteFineRecordFlow(fine) {
  // Decision: Confirm Deletion?
  const isDeletionConfirmed = await confirmAction({
    title: 'Confirm deletion?',
    message: `Delete ${fine.profiles.full_name}'s ${formatCurrency(fine.fine_amount, currencyCode)} fine? Its payment requests are deleted too. This cannot be undone.`,
    confirmLabel: 'Delete fine', isDanger: true,
  });
  if (!isDeletionConfirmed) {
    return; // No → End
  }

  try {
    // Yes → Delete Fine Record
    await deleteFineRecord(fine.id);
    // Update Outstanding Balance
    const newOutstandingBalance = await updateOutstandingBalance(fine.user_id);
    // Output: Show Success Message → End
    showToast(`Fine deleted. ${fine.profiles.full_name}'s outstanding balance is now ${formatCurrency(newOutstandingBalance, currencyCode)}.`);
  } catch (deleteError) {
    showToast(getErrorMessage(deleteError), 'error');
  }
  viewFineAndPaymentRecords();
}

/* =====================================================================
   Flowchart 4.5 Staff — Generate Fine Report
   Select Generate Fine Report → Retrieve All Fine and Payment Records → Calculate Total Fine Amount
   → Calculate Paid and Outstanding Amounts → Generate Fine Report → Display Fine Report → End
   ===================================================================== */
async function generateFineReportFlow() {
  const reportContainer = document.getElementById('fine-report-container');
  const generateButton = document.getElementById('generate-report-button');
  setButtonLoading(generateButton, true, 'Generating…');
  try {
    // Retrieve All Fine and Payment Records
    const { fines, paymentRequests } = await retrieveAllFineAndPaymentRecords();
    // Calculate Total Fine Amount → Calculate Paid and Outstanding Amounts → Generate Fine Report
    const fineReport = calculateFineReport(fines, paymentRequests);

    // Output: Display Fine Report → End
    reportContainer.innerHTML = `
      <div class="card" style="margin-bottom:1rem">
        <h3 style="margin-bottom:0.25rem">Fine report</h3>
        <p class="text-muted" style="margin:0">Generated ${formatDateTime(fineReport.generatedAt)} · ${fineReport.fineCount} fine(s)</p>
      </div>
      <div class="grid grid-four-columns" style="margin-bottom:1rem">
        <div class="card statistic-card"><span class="statistic-icon">${icon('sigma')}</span><span><span class="statistic-value">${formatCurrency(fineReport.totalFineAmount, currencyCode)}</span><br><span class="statistic-label">Total fine amount</span></span></div>
        <div class="card statistic-card"><span class="statistic-icon is-success">${icon('circle-check')}</span><span><span class="statistic-value">${formatCurrency(fineReport.paidAmount, currencyCode)}</span><br><span class="statistic-label">Paid</span></span></div>
        <div class="card statistic-card"><span class="statistic-icon is-danger">${icon('hourglass')}</span><span><span class="statistic-value">${formatCurrency(fineReport.outstandingAmount, currencyCode)}</span><br><span class="statistic-label">Outstanding (${formatCurrency(fineReport.pendingPaymentAmount, currencyCode)} awaiting approval)</span></span></div>
        <div class="card statistic-card"><span class="statistic-icon">${icon('hand-heart')}</span><span><span class="statistic-value">${formatCurrency(fineReport.waivedAmount, currencyCode)}</span><br><span class="statistic-label">Waived</span></span></div>
      </div>
      <div class="card">
        <div class="card-header"><h3>By student</h3></div>
        ${fineReport.studentRows.length === 0 ? '<p class="text-muted">No fines recorded.</p>' : `
        <table class="data-table is-responsive">
          <thead><tr><th>Student</th><th>Fines</th><th>Total</th><th>Paid</th><th>Outstanding</th></tr></thead>
          <tbody>${fineReport.studentRows.map((studentRow) => `
            <tr>
              <td data-label="Student"><span class="table-primary-text">${escapeHtml(studentRow.studentName)}</span><br><small>${escapeHtml(studentRow.studentIdentifier)}</small></td>
              <td data-label="Fines">${studentRow.fineCount}</td>
              <td data-label="Total">${formatCurrency(studentRow.totalAmount, currencyCode)}</td>
              <td data-label="Paid">${formatCurrency(studentRow.paidAmount, currencyCode)}</td>
              <td data-label="Outstanding"><strong>${formatCurrency(studentRow.outstandingAmount, currencyCode)}</strong></td>
            </tr>`).join('')}</tbody>
        </table>`}
      </div>`;
    document.getElementById('print-report-button').hidden = false;
    refreshIcons();
  } catch (reportError) {
    showToast(getErrorMessage(reportError), 'error');
  } finally {
    setButtonLoading(generateButton, false);
  }
}
document.getElementById('generate-report-button').addEventListener('click', generateFineReportFlow);
document.getElementById('print-report-button').addEventListener('click', () => window.print());

/* ================= Automatic overdue fine calculator (library rule) ================= */
const calculatorDueDateInput = document.getElementById('calculator-due-date');
const calculatorReturnDateInput = document.getElementById('calculator-return-date');
calculatorDueDateInput.value = getLibraryTodayDateString(-10);
calculatorReturnDateInput.value = getLibraryTodayDateString();

function updateFineCalculator() {
  if (!calculatorDueDateInput.value || !calculatorReturnDateInput.value) return;
  const { daysLate, fineAmount, isCapped } = calculateOverdueFine(calculatorDueDateInput.value, calculatorReturnDateInput.value, libraryPolicies);
  document.getElementById('fine-calculator-result').innerHTML = `
    <div class="notice ${fineAmount ? 'is-warning' : 'is-success'}">${icon(fineAmount ? 'receipt' : 'circle-check')}
      <div>
        <p style="font-size:1.4rem;font-weight:700">${formatCurrency(fineAmount, currencyCode)}</p>
        <p>${daysLate} day(s) late × ${formatCurrency(libraryPolicies.overdue_fine_per_day, currencyCode)}/day${isCapped ? ` — capped at the ${formatCurrency(libraryPolicies.maximum_fine_per_item, currencyCode)} maximum` : ''}.</p>
      </div>
    </div>`;
  refreshIcons();
}
calculatorDueDateInput.addEventListener('input', updateFineCalculator);
calculatorReturnDateInput.addEventListener('input', updateFineCalculator);

/* ================= Library rules (library_policies table — configurable daily fine rate) ================= */
const POLICY_FIELDS = [
  { fieldName: 'loan_period_days', label: 'Loan period (days)', step: 1 },
  { fieldName: 'maximum_active_borrowings', label: 'Max books per student', step: 1 },
  { fieldName: 'maximum_renewals', label: 'Renewals allowed', step: 1 },
  { fieldName: 'renewal_extension_days', label: 'Days added per renewal', step: 1 },
  { fieldName: 'overdue_fine_per_day', label: `Overdue fine per day (${currencyCode})`, step: 0.1 },
  { fieldName: 'maximum_fine_per_item', label: `Max overdue fine per book (${currencyCode})`, step: 0.5 },
  { fieldName: 'reservation_hold_days', label: 'Reservation pickup window (days)', step: 1 },
  { fieldName: 'maximum_booking_hours_per_day', label: 'Room hours per student per day', step: 1 },
  { fieldName: 'library_opening_hour', label: 'Opening hour (0–23)', step: 1 },
  { fieldName: 'library_closing_hour', label: 'Closing hour (1–24)', step: 1 },
];
const policiesForm = document.getElementById('library-policies-form');
policiesForm.innerHTML = POLICY_FIELDS.map((policyField) => `
  <div class="form-field"><label class="form-label" for="policy-${policyField.fieldName}">${policyField.label}</label>
    <input class="form-input" id="policy-${policyField.fieldName}" name="${policyField.fieldName}" type="number" min="0" step="${policyField.step}" value="${libraryPolicies[policyField.fieldName]}" required></div>`).join('')
  + '<div class="form-actions spans-full form-field"><button class="button button-primary" type="submit" id="save-policies-button">Save rules</button></div>';

policiesForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const formValues = getFormValues(policiesForm);
  const updatedPolicies = {};
  for (const policyField of POLICY_FIELDS) {
    updatedPolicies[policyField.fieldName] = Number(formValues[policyField.fieldName]);
  }
  if (updatedPolicies.library_opening_hour >= updatedPolicies.library_closing_hour) return showToast('Opening hour must be before closing hour.', 'error');

  const saveButton = document.getElementById('save-policies-button');
  setButtonLoading(saveButton, true, 'Saving…');
  const { data, error } = await supabaseClient.from('library_policies').update(updatedPolicies).eq('id', 1).select().single();
  setButtonLoading(saveButton, false);
  if (error) return showToast(getErrorMessage(error), 'error');
  libraryPolicies = data;
  updateFineCalculator();
  showToast('Library rules updated. New loans, fines and bookings will use them.');
});

/* ================= Start ================= */
document.getElementById('payment-status-filter').addEventListener('change', displayFineRecords);
fineSearchInput.addEventListener('input', debounce(displayFineRecords));
updateFineCalculator();
await viewFineAndPaymentRecords();
viewStudentFineReports();

subscribeToTableChanges({
  channelName: 'fine-management',
  tableNames: ['fines', 'payment_requests', 'profiles'],
  onChange: viewFineAndPaymentRecords,
});
subscribeToTableChanges({ channelName: 'fine-reports', tableNames: ['fine_reports', 'fines'], onChange: viewStudentFineReports });

// History tab (Module 4): every closed fine and answered payment request
startHistoryTab({ loadHistoryItems: () => loadFineHistory(), realtimeTables: ['fines', 'payment_requests', 'fine_reports'], showPerson: true });

/**
 * MODULE 4 (Student) — My Fines and My Payments
 *   4.1 Student  Pay Fine (simulated payment: choose a method → Pay → "Payment Complete" receipt)
 *   4.2 Student  View My Fines
 *   Student Fine Report: summary bar (unpaid / paid / waived), "Report issue" on a fine, printable fine statement
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FINE_REPORT_REASONS, FINE_REPORT_STATUS_LABELS, FINE_TYPE_LABELS, PAYMENT_METHOD_LABELS, STUDENT_PAYMENT_METHODS,
  calculateStudentFineSummary, findPendingFineReport, getFinePaymentStatus, payFine, retrieveOwnFineAndPaymentRecords,
  retrieveOwnFineReports, submitFineReport, validateFineReport,
} from '../../modules/module-4-fines-and-payments.js';
import {
  createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate, formatDateTime, formatStatusLabel,
  getErrorMessage, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadFineHistory } from '../../core/history-sources.js';

// Start → Open My Fines (Open Fine Module / Open My Payment Requests use the same page)
const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'fines-and-payments', pageTitle: 'My Fines' });
const libraryPolicies = await fetchLibraryPolicies();
document.getElementById('fine-policy-text').textContent =
  `Overdue fines are ${formatCurrency(libraryPolicies.overdue_fine_per_day)} per day (max ${formatCurrency(libraryPolicies.maximum_fine_per_item)} per book). `
  + 'Choose a payment method and click Pay (payments are simulated for this project).';

let myFines = [];
let myPaymentRequests = [];
let myFineReports = [];

/* =====================================================================
   Flowchart 4.2 Student — View My Fines
   Open My Fines → Retrieve Own Fine and Payment Records → Records Found?
     No  → Display No Records Found → End
     Yes → Display Fine Details and Outstanding Balance → Display Payment Status and History → End
   ===================================================================== */
async function viewMyFines() {
  const myFinesContainer = document.getElementById('my-fines-container');
  myFinesContainer.innerHTML = renderLoadingState();

  // Retrieve Own Fine and Payment Records
  let fineAndPaymentRecords;
  try {
    fineAndPaymentRecords = await retrieveOwnFineAndPaymentRecords(userProfile.id);
    myFineReports = await retrieveOwnFineReports(userProfile.id);
  } catch (loadError) {
    myFinesContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load your fines', message: getErrorMessage(loadError) });
    refreshIcons();
    return;
  }
  myFines = fineAndPaymentRecords.fines;
  myPaymentRequests = fineAndPaymentRecords.paymentRequests;

  // Decision: Records Found?
  const noRecordsElement = document.getElementById('no-fine-records');
  const recordsContent = document.getElementById('fine-records-content');
  if (myFines.length === 0 && myPaymentRequests.length === 0) {
    // No → Display No Records Found
    noRecordsElement.innerHTML = `<div class="card">${renderEmptyState({ iconName: 'party-popper', title: 'No records found', message: 'You have no fines. Keep returning books on time!' })}</div>`;
    noRecordsElement.hidden = false;
    recordsContent.hidden = true;
    refreshIcons();
    return;
  }
  noRecordsElement.hidden = true;
  recordsContent.hidden = false;

  // Yes → Display Fine Details and Outstanding Balance
  displayFineDetailsAndOutstandingBalance(fineAndPaymentRecords.outstandingBalance);
  // → Display Payment Status and History
  displayPaymentStatusAndHistory();
  displayMyFineReports();
}

function displayFineDetailsAndOutstandingBalance(outstandingBalance) {
  document.getElementById('outstanding-balance-chip').textContent = `Outstanding: ${formatCurrency(outstandingBalance)}`;
  // Personal fine summary bar
  const fineSummary = calculateStudentFineSummary(myFines);
  document.getElementById('summary-total-unpaid').textContent = formatCurrency(fineSummary.totalUnpaid);
  document.getElementById('summary-total-paid').textContent = formatCurrency(fineSummary.totalPaid);
  document.getElementById('summary-total-waived').textContent = formatCurrency(fineSummary.totalWaived);
  const myFinesContainer = document.getElementById('my-fines-container');
  if (myFines.length === 0) {
    myFinesContainer.innerHTML = '<p class="text-muted">No fines.</p>';
    return;
  }
  myFinesContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your fines</caption>
      <thead><tr><th>Type</th><th>Details</th><th>Issued</th><th>Amount</th><th>Payment status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${myFines.map((fine) => {
        const paymentStatus = getFinePaymentStatus(fine, myPaymentRequests);
        const bookTitle = fine.borrowings?.book_items?.books?.title;
        return `
        <tr>
          <td data-label="Type">${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)}</td>
          <td data-label="Details">${bookTitle ? `<span class="table-primary-text">${escapeHtml(bookTitle)}</span><br>` : ''}<small>${escapeHtml(fine.fine_reason || '')}</small></td>
          <td data-label="Issued">${formatDate(fine.issued_at)}</td>
          <td data-label="Amount"><strong>${formatCurrency(fine.fine_amount)}</strong></td>
          <td data-label="Payment status">${createStatusBadge(paymentStatus, paymentStatus === 'pending' ? 'Payment pending' : null)}</td>
          <td class="table-actions">${paymentStatus === 'unpaid'
            ? `<button class="button button-primary button-small" data-pay-fine="${fine.id}">${icon('credit-card')} Pay</button>` : ''}
            ${findPendingFineReport(myFineReports, fine.id)
              ? createStatusBadge('pending', 'Report under review')
              : (fine.fine_status !== 'cancelled' ? `<button class="button button-secondary button-small" data-report-fine="${fine.id}">${icon('flag')} Report issue</button>` : '')}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

function displayPaymentStatusAndHistory() {
  const paymentRequestsContainer = document.getElementById('payment-requests-container');
  if (myPaymentRequests.length === 0) {
    paymentRequestsContainer.innerHTML = '<p class="text-muted">No payments yet. Use "Pay" on a fine above.</p>';
    return;
  }
  paymentRequestsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your payments</caption>
      <thead><tr><th>Paid on</th><th>Method</th><th>Receipt no.</th><th>Amount</th><th>Status</th></tr></thead>
      <tbody>${myPaymentRequests.map((paymentRequest) => `
        <tr>
          <td data-label="Paid on">${formatDateTime(paymentRequest.created_at)}</td>
          <td data-label="Method">${escapeHtml(PAYMENT_METHOD_LABELS[paymentRequest.payment_method])}</td>
          <td data-label="Receipt no."><small>${escapeHtml(paymentRequest.payment_reference)}</small></td>
          <td data-label="Amount">${formatCurrency(paymentRequest.payment_amount)}</td>
          <td data-label="Status">${createStatusBadge(paymentRequest.request_status, paymentRequest.request_status === 'approved' ? 'Paid' : null)}</td>
        </tr>`).join('')}</tbody>
    </table>`;
  refreshIcons();
}

/** "My fine reports": every report this student sent, its status and the staff reply. */
function displayMyFineReports() {
  const fineReportsContainer = document.getElementById('fine-reports-container');
  if (myFineReports.length === 0) {
    fineReportsContainer.innerHTML = '<p class="text-muted">No reports. If a fine looks wrong, use "Report issue" on it above.</p>';
    return;
  }
  fineReportsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your fine reports</caption>
      <thead><tr><th>Sent</th><th>Fine</th><th>Reason</th><th>Status</th><th>Staff reply</th></tr></thead>
      <tbody>${myFineReports.map((fineReport) => {
        const reportedFine = myFines.find((fine) => fine.id === fineReport.fine_id);
        return `
        <tr>
          <td data-label="Sent">${formatDateTime(fineReport.created_at)}</td>
          <td data-label="Fine">${reportedFine ? `${escapeHtml(FINE_TYPE_LABELS[reportedFine.fine_type] || reportedFine.fine_type)} · ${formatCurrency(reportedFine.fine_amount)}` : '—'}</td>
          <td data-label="Reason"><strong>${escapeHtml(FINE_REPORT_REASONS[fineReport.report_reason])}</strong><br><small>${escapeHtml(fineReport.report_description)}</small></td>
          <td data-label="Status">${createStatusBadge(fineReport.report_status, FINE_REPORT_STATUS_LABELS[fineReport.report_status])}</td>
          <td data-label="Staff reply">${escapeHtml(fineReport.staff_response || '—')}</td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
}

/* =====================================================================
   Student Fine Report — Report Issue on a fine (dispute)
   Select Fine → Report issue → Choose Reason and Explain → Submit
     → Decision: Valid report?  No → Show error under the field → back to input
     → Yes → Save report (Pending review) → Display "Report sent" → End
   ===================================================================== */
function reportFineIssueFlow(fine) {
  const { modalElement, closeModal } = openModal({
    title: 'Report an issue with this fine',
    bodyHtml: `
      <p class="text-muted">About: <strong>${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)} fine · ${formatCurrency(fine.fine_amount)}</strong>${fine.fine_reason ? ` — ${escapeHtml(fine.fine_reason)}` : ''}</p>
      <form id="fine-report-form" class="form-grid" novalidate>
        <div class="form-field"><label class="form-label" for="fine-report-reason-select">What is wrong?</label>
          <select class="form-select" id="fine-report-reason-select" name="report_reason">
            <option value="">Choose a reason</option>
            ${Object.entries(FINE_REPORT_REASONS).map(([reasonKey, reasonLabel]) => `<option value="${reasonKey}">${escapeHtml(reasonLabel)}</option>`).join('')}
          </select><span class="form-error" data-error-for="report_reason" hidden></span></div>
        <div class="form-field"><label class="form-label" for="fine-report-description-input">Explain briefly</label>
          <textarea class="form-textarea" id="fine-report-description-input" name="report_description" maxlength="500" placeholder="e.g. I returned the book at the counter on 12 Nov before closing time."></textarea>
          <span class="form-error" data-error-for="report_description" hidden></span></div>
      </form>
      <p class="form-help">Library staff will review your report. The fine stays as it is until they answer.</p>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="fine-report-form" id="submit-fine-report-button">${icon('send')} Send report</button>`,
  });
  refreshIcons();

  modalElement.querySelector('#fine-report-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const reportForm = event.target;
    const reportDetails = {
      report_reason: reportForm.querySelector('[name="report_reason"]').value,
      report_description: reportForm.querySelector('[name="report_description"]').value,
    };
    // Decision: Valid report?
    const validationErrors = validateFineReport(reportDetails);
    for (const errorElement of reportForm.querySelectorAll('[data-error-for]')) {
      errorElement.textContent = validationErrors[errorElement.dataset.errorFor] || '';
      errorElement.hidden = !validationErrors[errorElement.dataset.errorFor];
    }
    if (Object.keys(validationErrors).length) return; // No → back to input

    // Yes → Save report (Pending review)
    const submitButton = modalElement.querySelector('#submit-fine-report-button');
    setButtonLoading(submitButton, true, 'Sending…');
    try {
      await submitFineReport(userProfile.id, fine.id, reportDetails);
    } catch (reportError) {
      setButtonLoading(submitButton, false);
      showToast(getErrorMessage(reportError), 'error');
      return;
    }
    closeModal();
    showToast('Report sent. Staff will review it — follow its status under "My fine reports".');
    viewMyFines();
  });
}

/* ---------------- Print / Save fine report (a clean fine statement; css/pages.css prints only this) ---------------- */
function printFineStatement() {
  const fineSummary = calculateStudentFineSummary(myFines);
  let statementElement = document.getElementById('fine-statement');
  if (!statementElement) {
    statementElement = document.createElement('section');
    statementElement.id = 'fine-statement';
    statementElement.className = 'fine-statement';
    document.body.append(statementElement);
  }
  statementElement.innerHTML = `
    <h1>Library Tracker — Fine statement</h1>
    <p>${escapeHtml(userProfile.full_name)} (${escapeHtml(userProfile.library_identifier)}) · Generated ${escapeHtml(formatDateTime(new Date().toISOString()))}</p>
    <table class="data-table">
      <tbody>
        <tr><th>Total unpaid</th><td>${formatCurrency(fineSummary.totalUnpaid)}</td></tr>
        <tr><th>Total paid</th><td>${formatCurrency(fineSummary.totalPaid)}</td></tr>
        <tr><th>Total waived</th><td>${formatCurrency(fineSummary.totalWaived)}</td></tr>
      </tbody>
    </table>
    <h2>Fines</h2>
    ${myFines.length === 0 ? '<p>No fines.</p>' : `
    <table class="data-table">
      <thead><tr><th>Issued</th><th>Type</th><th>Details</th><th>Amount</th><th>Status</th></tr></thead>
      <tbody>${myFines.map((fine) => `
        <tr>
          <td>${formatDate(fine.issued_at)}</td>
          <td>${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)}</td>
          <td>${escapeHtml([fine.borrowings?.book_items?.books?.title, fine.fine_reason].filter(Boolean).join(' — '))}</td>
          <td>${formatCurrency(fine.fine_amount)}</td>
          <td>${escapeHtml(getFinePaymentStatus(fine, myPaymentRequests) === 'pending' ? 'Payment pending' : formatStatusLabel(fine.fine_status))}</td>
        </tr>`).join('')}</tbody>
    </table>`}`;
  document.body.classList.add('is-printing-fine-statement');
  window.print();
  document.body.classList.remove('is-printing-fine-statement');
}
document.getElementById('print-fine-statement-button').addEventListener('click', printFineStatement);

/* =====================================================================
   Flowchart 4.1 Student — Pay Fine (SIMULATED online payment)
   Select Outstanding Fine → Choose Payment Method → Pay
     no method chosen → Show Error Message → back to Choose Payment Method
     → (database) mock transaction reference, fine set to Paid, balance updated
     → Display "Payment Complete" receipt → End
   ===================================================================== */
async function payFineFlow(fine) {
  const fineLabel = `${FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type} fine`;
  const { modalElement, closeModal } = openModal({
    title: 'Pay fine',
    bodyHtml: `
      <dl class="detail-list" style="margin-bottom:1rem">
        <dt>Fine</dt><dd>${escapeHtml(fineLabel)}${fine.fine_reason ? ` — ${escapeHtml(fine.fine_reason)}` : ''}</dd>
        <dt>Amount to pay</dt><dd><strong>${formatCurrency(fine.fine_amount)}</strong></dd>
      </dl>
      <form id="pay-fine-form" novalidate>
        <fieldset class="form-field" style="border:none;padding:0;margin:0">
          <legend class="form-label">Payment method</legend>
          ${STUDENT_PAYMENT_METHODS.map((paymentMethod) => `
            <label class="cluster" style="gap:0.5rem;padding:0.4rem 0"><input type="radio" name="payment_method" value="${paymentMethod}"> ${escapeHtml(PAYMENT_METHOD_LABELS[paymentMethod])}</label>`).join('')}
          <span class="form-error" data-error-for="payment_method" hidden></span>
        </fieldset>
        <p class="form-help">This is a simulated payment for the project: no money is taken.</p>
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="pay-fine-form" id="pay-now-button">${icon('credit-card')} Pay ${formatCurrency(fine.fine_amount)}</button>`,
  });
  refreshIcons();

  modalElement.querySelector('#pay-fine-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const paymentMethod = event.target.querySelector('input[name="payment_method"]:checked')?.value;
    const errorElement = event.target.querySelector('[data-error-for="payment_method"]');
    errorElement.textContent = paymentMethod ? '' : 'Choose a payment method.';
    errorElement.hidden = Boolean(paymentMethod);
    if (!paymentMethod) return; // back to Choose Payment Method

    const payButton = modalElement.querySelector('#pay-now-button');
    setButtonLoading(payButton, true, 'Processing payment…');
    try {
      const receipt = await payFine(fine.id, paymentMethod);
      closeModal();
      showPaymentCompleteReceipt(receipt, fineLabel);
      viewMyFines();
    } catch (paymentError) {
      setButtonLoading(payButton, false);
      errorElement.textContent = getErrorMessage(paymentError);
      errorElement.hidden = false;
    }
  });
}

/** Output: Display "Payment Complete" with the receipt details */
function showPaymentCompleteReceipt(receipt, fineLabel) {
  openModal({
    title: 'Payment Complete',
    bodyHtml: `
      <div class="notice is-success" style="margin-bottom:1rem">${icon('circle-check')}<p><strong>Thank you! Your fine is paid.</strong></p></div>
      <h3 style="margin:0 0 0.75rem">Library Tracker — payment receipt</h3>
      <dl class="detail-list" id="payment-receipt">
        <dt>Receipt no.</dt><dd><strong>${escapeHtml(receipt.payment_reference)}</strong></dd>
        <dt>Paid for</dt><dd>${escapeHtml(fineLabel)}${receipt.fine_reason ? ` — ${escapeHtml(receipt.fine_reason)}` : ''}</dd>
        <dt>Amount paid</dt><dd>${formatCurrency(receipt.payment_amount)}</dd>
        <dt>Payment method</dt><dd>${escapeHtml(PAYMENT_METHOD_LABELS[receipt.payment_method])}</dd>
        <dt>Date and time</dt><dd>${escapeHtml(formatDateTime(receipt.paid_at))}</dd>
        <dt>Paid by</dt><dd>${escapeHtml(userProfile.full_name)} (${escapeHtml(userProfile.library_identifier)})</dd>
        <dt>Outstanding balance now</dt><dd>${formatCurrency(receipt.outstanding_balance)}</dd>
      </dl>`,
    footerHtml: `<button class="button button-secondary" id="print-receipt-button">${icon('printer')} Print receipt</button>
                 <button class="button button-primary" data-close-modal>Done</button>`,
  }).modalElement.querySelector('#print-receipt-button').addEventListener('click', () => {
    document.body.classList.add('is-printing-receipt'); // css/pages.css prints only the receipt
    window.print();
    document.body.classList.remove('is-printing-receipt');
  });
  refreshIcons();
}

/* ---------------- Input: Select Outstanding Fine ---------------- */
document.getElementById('my-fines-container').addEventListener('click', (event) => {
  const payButton = event.target.closest('[data-pay-fine]');
  if (payButton) payFineFlow(myFines.find((fine) => fine.id === payButton.dataset.payFine));
  const reportButton = event.target.closest('[data-report-fine]');
  if (reportButton) reportFineIssueFlow(myFines.find((fine) => fine.id === reportButton.dataset.reportFine));
});

/* ---------------- Start ---------------- */
viewMyFines();

subscribeToTableChanges({
  channelName: 'my-fines',
  tableNames: ['fines', 'payment_requests', 'profiles', 'fine_reports'],
  onChange: viewMyFines,
});

// History tab (Module 4): paid / waived / cancelled fines and answered payment requests
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadFineHistory({ userId: userProfile.id }), realtimeTables: ['fines', 'payment_requests', 'fine_reports'] });

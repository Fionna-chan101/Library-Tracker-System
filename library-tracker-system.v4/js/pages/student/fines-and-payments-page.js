/**
 * MODULE 4 (Student) — My Fines and My Payments
 *   4.1 Student  Pay Fine (simulated payment: choose a method → Pay → "Payment Complete" receipt)
 *   4.2 Student  View My Fines
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FINE_TYPE_LABELS, PAYMENT_METHOD_LABELS, STUDENT_PAYMENT_METHODS, getFinePaymentStatus, payFine, retrieveOwnFineAndPaymentRecords,
} from '../../modules/module-4-fines-and-payments.js';
import {
  createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate, formatDateTime,
  getErrorMessage, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, setupTabs,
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
}

function displayFineDetailsAndOutstandingBalance(outstandingBalance) {
  document.getElementById('outstanding-balance-chip').textContent = `Outstanding: ${formatCurrency(outstandingBalance)}`;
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
            ? `<button class="button button-primary button-small" data-pay-fine="${fine.id}">${icon('credit-card')} Pay</button>` : ''}</td>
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
});

/* ---------------- Start ---------------- */
viewMyFines();

subscribeToTableChanges({
  channelName: 'my-fines',
  tableNames: ['fines', 'payment_requests', 'profiles'],
  onChange: viewMyFines,
});

// History tab (Module 4): paid / waived / cancelled fines and answered payment requests
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadFineHistory({ userId: userProfile.id }), realtimeTables: ['fines', 'payment_requests'] });

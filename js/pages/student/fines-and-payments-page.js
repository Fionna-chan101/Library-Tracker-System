/**
 * MODULE 4 (Student) — My Fines and My Payment Requests
 *   4.1 Student  Create Payment Request
 *   4.2 Student  View My Fines
 *   4.3 Student  Edit Payment Request
 *   4.4 Student  Cancel Payment Request
 */
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  FINE_TYPE_LABELS, PAYMENT_METHOD_LABELS, STUDENT_PAYMENT_METHODS, cancelPaymentRequest, createPaymentRequest,
  findPendingPaymentRequest, getFinePaymentStatus, isPaymentRequestPending, retrieveOwnFineAndPaymentRecords,
  updatePaymentRequest, validatePaymentDetails,
} from '../../modules/module-4-fines-and-payments.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate,
  getErrorMessage, getLibraryTodayDateString, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState,
  setButtonLoading, showToast,
} from '../../core/user-interface-helpers.js';

// Start → Open My Fines (Open Fine Module / Open My Payment Requests use the same page)
const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'fines-and-payments', pageTitle: 'My Fines' });
const libraryPolicies = await fetchLibraryPolicies();
document.getElementById('fine-policy-text').textContent =
  `Overdue fines are ${formatCurrency(libraryPolicies.overdue_fine_per_day)} per day (max ${formatCurrency(libraryPolicies.maximum_fine_per_item)} per book). `
  + 'Pay online, then send your payment details — the library confirms them.';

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
    paymentRequestsContainer.innerHTML = '<p class="text-muted">No payment requests yet. Use "Pay" on a fine above.</p>';
    return;
  }
  paymentRequestsContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Your payment requests</caption>
      <thead><tr><th>Sent</th><th>Method</th><th>Reference</th><th>Amount</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${myPaymentRequests.map((paymentRequest) => `
        <tr>
          <td data-label="Sent">${formatDate(paymentRequest.created_at)}<br><small>paid ${formatDate(paymentRequest.payment_date)}</small></td>
          <td data-label="Method">${escapeHtml(PAYMENT_METHOD_LABELS[paymentRequest.payment_method])}</td>
          <td data-label="Reference"><small>${escapeHtml(paymentRequest.payment_reference)}</small></td>
          <td data-label="Amount">${formatCurrency(paymentRequest.payment_amount)}</td>
          <td data-label="Status">${createStatusBadge(paymentRequest.request_status)}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-edit-request="${paymentRequest.id}">${icon('pencil')} Edit</button>
            <button class="button button-ghost button-small" data-cancel-request="${paymentRequest.id}">${icon('x')} Cancel</button>
          </td>
        </tr>`).join('')}</tbody>
    </table>`;
  refreshIcons();
}

/* ---------------------------------------------------------------------
   Payment details form, shared by 4.1 (Enter Payment Details) and 4.3 (Edit Payment Details).
   Runs the "Valid?" loop: invalid → Show Error Message → back to the form.
   Calls saveValidPaymentDetails() once the details are valid; returns its result, or null if closed.
   --------------------------------------------------------------------- */
async function runPaymentDetailsForm({ title, fine, initialPaymentDetails, submitLabel, saveValidPaymentDetails }) {
  const { modalElement, closeModal } = openModal({
    title,
    bodyHtml: `
      <p>${escapeHtml(FINE_TYPE_LABELS[fine.fine_type] || fine.fine_type)} fine of <strong>${formatCurrency(fine.fine_amount)}</strong>
        ${fine.fine_reason ? `— ${escapeHtml(fine.fine_reason)}` : ''}</p>
      <div id="payment-form-message" aria-live="assertive"></div>
      <form id="payment-details-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field"><label class="form-label" for="payment-method-select">How did you pay?</label>
          <select class="form-select" id="payment-method-select" name="payment_method">
            <option value="">Choose…</option>
            ${STUDENT_PAYMENT_METHODS.map((paymentMethod) => `<option value="${paymentMethod}" ${initialPaymentDetails.payment_method === paymentMethod ? 'selected' : ''}>${PAYMENT_METHOD_LABELS[paymentMethod]}</option>`).join('')}
          </select><span class="form-error" data-error-for="payment_method" hidden></span></div>
        <div class="form-field"><label class="form-label" for="payment-amount-input">Amount paid (RM)</label>
          <input class="form-input" id="payment-amount-input" name="payment_amount" inputmode="decimal" value="${escapeHtml(initialPaymentDetails.payment_amount)}">
          <span class="form-error" data-error-for="payment_amount" hidden></span></div>
        <div class="form-field"><label class="form-label" for="payment-reference-input">Payment reference number</label>
          <input class="form-input" id="payment-reference-input" name="payment_reference" value="${escapeHtml(initialPaymentDetails.payment_reference)}" placeholder="e.g. FPX-20261127-8812" autocomplete="off">
          <span class="form-help">Shown on your bank or e-wallet receipt.</span>
          <span class="form-error" data-error-for="payment_reference" hidden></span></div>
        <div class="form-field"><label class="form-label" for="payment-date-input">Payment date</label>
          <input class="form-input" id="payment-date-input" name="payment_date" type="date" value="${initialPaymentDetails.payment_date}" max="${getLibraryTodayDateString()}">
          <span class="form-error" data-error-for="payment_date" hidden></span></div>
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Close</button>
                 <button class="button button-primary" type="submit" form="payment-details-form" id="payment-submit-button">${escapeHtml(submitLabel)}</button>`,
    onClose: () => paymentFormWaiter.cancel(),
  });
  const paymentForm = modalElement.querySelector('#payment-details-form');
  const paymentFormWaiter = createFormSubmissionWaiter(paymentForm);
  const showFormMessage = (message) => {
    modalElement.querySelector('#payment-form-message').innerHTML = message
      ? `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
    refreshIcons();
  };

  // The "No" arrow of "Valid Details? / Valid Changes?" returns to this loop
  while (true) {
    // Input: Enter (or Edit) Payment Details
    const paymentDetails = await paymentFormWaiter.nextSubmission();
    if (paymentDetails === null) return null; // closed → End

    // Decision: Valid Details?
    const validationErrors = validatePaymentDetails(paymentDetails, fine);
    for (const errorElement of paymentForm.querySelectorAll('[data-error-for]')) {
      const message = validationErrors[errorElement.dataset.errorFor] || '';
      errorElement.textContent = message;
      errorElement.hidden = !message;
    }
    if (Object.keys(validationErrors).length > 0) {
      // No → Show Error Message → back to the form
      showFormMessage('Please fix the highlighted payment details.');
      continue;
    }

    // Yes → save (the database checks the same rules again)
    const submitButton = modalElement.querySelector('#payment-submit-button');
    setButtonLoading(submitButton, true, 'Sending…');
    try {
      const saveResult = await saveValidPaymentDetails(paymentDetails);
      closeModal();
      return saveResult;
    } catch (saveError) {
      setButtonLoading(submitButton, false);
      showFormMessage(getErrorMessage(saveError));
    }
  }
}

/* =====================================================================
   Flowchart 4.1 Student — Create Payment Request
   Select Outstanding Fine → Enter Payment Details → Valid Details?
     No  → Show Error Message → back to Enter Payment Details
     Yes → Create Payment Request → Set Status to Pending → Display Payment Request Status → End
   ===================================================================== */
async function createPaymentRequestFlow(fine) {
  // Guard: one pending request per fine (it is shown as "Payment pending")
  if (findPendingPaymentRequest(myPaymentRequests, fine.id)) {
    showToast('A payment request for this fine is already pending.', 'warning');
    return;
  }

  const paymentRequestResult = await runPaymentDetailsForm({
    title: 'Pay fine',
    fine,
    initialPaymentDetails: { payment_method: '', payment_amount: Number(fine.fine_amount).toFixed(2), payment_reference: '', payment_date: getLibraryTodayDateString() },
    submitLabel: 'Send payment request',
    // Create Payment Request → Set Status to Pending
    saveValidPaymentDetails: (paymentDetails) => createPaymentRequest(fine.id, paymentDetails),
  });
  if (!paymentRequestResult) return;

  // Output: Display Payment Request Status → End
  showToast(`Payment request sent — status: ${paymentRequestResult.request_status}. The library will confirm it.`, 'success', 6000);
  viewMyFines();
}

/* =====================================================================
   Flowchart 4.3 Student — Edit Payment Request
   Select Payment Request → Request Pending?
     No  → Display Editing Not Allowed → End
     Yes → Edit Payment Details → Valid Changes?
             No  → Show Error Message → back to Edit Payment Details
             Yes → Update Payment Request → Show Success Message → End
   ===================================================================== */
async function editPaymentRequestFlow(paymentRequest) {
  // Decision: Request Pending?
  if (!isPaymentRequestPending(paymentRequest)) {
    // No → Display Editing Not Allowed → End
    showToast(`Editing not allowed: this request is already ${paymentRequest.request_status}.`, 'warning');
    return;
  }

  // Yes → Edit Payment Details (loop until valid)
  const fine = myFines.find((myFine) => myFine.id === paymentRequest.fine_id);
  const updateResult = await runPaymentDetailsForm({
    title: 'Edit payment request',
    fine,
    initialPaymentDetails: {
      payment_method: paymentRequest.payment_method,
      payment_amount: Number(paymentRequest.payment_amount).toFixed(2),
      payment_reference: paymentRequest.payment_reference,
      payment_date: paymentRequest.payment_date,
    },
    submitLabel: 'Save changes',
    // Update Payment Request
    saveValidPaymentDetails: (paymentDetails) => updatePaymentRequest(paymentRequest.id, paymentDetails),
  });
  if (!updateResult) return;

  // Output: Show Success Message → End
  showToast('Payment request updated.');
  viewMyFines();
}

/* =====================================================================
   Flowchart 4.4 Student — Cancel Payment Request
   Select Payment Request → Request Pending?
     No  → Display Cancellation Not Allowed → End
     Yes → Confirm Cancellation?  No → End
                                  Yes → Cancel Payment Request → Display Cancellation Status → End
   ===================================================================== */
async function cancelPaymentRequestFlow(paymentRequest) {
  // Decision: Request Pending?
  if (!isPaymentRequestPending(paymentRequest)) {
    // No → Display Cancellation Not Allowed → End
    showToast(`Cancellation not allowed: this request is already ${paymentRequest.request_status}.`, 'warning');
    return;
  }

  // Yes → Decision: Confirm Cancellation?
  const isCancellationConfirmed = await confirmAction({
    title: 'Confirm cancellation?',
    message: `Cancel your payment request of ${formatCurrency(paymentRequest.payment_amount)} (ref. ${paymentRequest.payment_reference})?`,
    confirmLabel: 'Cancel request', isDanger: true,
  });
  if (!isCancellationConfirmed) {
    return; // No → End
  }

  // Yes → Cancel Payment Request
  try {
    const cancellationResult = await cancelPaymentRequest(paymentRequest.id);
    // Output: Display Cancellation Status → End
    showToast(`Payment request ${cancellationResult.request_status}. The fine is unpaid again.`);
  } catch (cancelError) {
    showToast(getErrorMessage(cancelError), 'error');
  }
  viewMyFines();
}

/* ---------------- Input: Select Outstanding Fine / Select Payment Request ---------------- */
document.getElementById('my-fines-container').addEventListener('click', (event) => {
  const payButton = event.target.closest('[data-pay-fine]');
  if (payButton) createPaymentRequestFlow(myFines.find((fine) => fine.id === payButton.dataset.payFine));
});
document.getElementById('payment-requests-container').addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-request]');
  const cancelButton = event.target.closest('[data-cancel-request]');
  if (editButton) editPaymentRequestFlow(myPaymentRequests.find((paymentRequest) => paymentRequest.id === editButton.dataset.editRequest));
  if (cancelButton) cancelPaymentRequestFlow(myPaymentRequests.find((paymentRequest) => paymentRequest.id === cancelButton.dataset.cancelRequest));
});

/* ---------------- Start ---------------- */
viewMyFines();

subscribeToTableChanges({
  channelName: 'my-fines',
  tableNames: ['fines', 'payment_requests', 'profiles'],
  onChange: viewMyFines,
});

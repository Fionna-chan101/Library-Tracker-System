/**
 * =====================================================================
 * MODULE 4 — Fines & Payments
 * Data and validation for flowcharts 4.1 – 4.5 (Staff and Student).
 * The pages call these functions in the exact order of the flowchart boxes.
 *
 *   4.1 Staff   Create Fine Record            → retrieveStudentBorrowingRecords, validatePenaltyDetails,
 *                                               createFineRecord, updateOutstandingBalance
 *   4.1 Student Pay Fine (simulated payment)  → payFine
 *   4.2 Staff   View Fine & Payment Records   → retrieveFineAndPaymentRecords
 *   4.2 Student View My Fines                 → retrieveOwnFineAndPaymentRecords
 *   4.3 Staff   Edit Fine Amount / Status     → validateFineChanges, updateFineRecord, updateOutstandingBalance
 *   4.4 Staff   Delete Fine Record            → deleteFineRecord, updateOutstandingBalance
 *   4.5 Staff   Generate Fine Report          → retrieveAllFineAndPaymentRecords, calculateFineReport
 * =====================================================================
 */
import { supabaseClient } from '../../config/supabase-config.js';

export const FINE_TYPE_LABELS = { overdue: 'Overdue', damage: 'Damage', lost: 'Lost book', other: 'Other' };
export const FINE_STATUS_OPTIONS = ['unpaid', 'paid', 'waived'];
export const PAYMENT_METHOD_LABELS = { online_banking: 'Online banking (FPX)', e_wallet: 'E-wallet', card: 'Debit / credit card', counter_cash: 'Cash at counter' };
export const STUDENT_PAYMENT_METHODS = ['online_banking', 'e_wallet', 'card'];

const MAXIMUM_FINE_AMOUNT = 10000;

/** True when the value is a number with at most 2 decimal places, between 0.01 and the maximum. */
function isValidMoneyAmount(amountValue) {
  // Check the text form, e.g. "12" or "12.50" (avoids rounding problems such as 0.29 * 100 = 28.999…)
  if (!/^\d+(\.\d{1,2})?$/.test(String(amountValue).trim())) return false;
  const amount = Number(amountValue);
  return amount > 0 && amount <= MAXIMUM_FINE_AMOUNT;
}

/* ---------------------------------------------------------------------
   Shared step: "Update Outstanding Balance"
   --------------------------------------------------------------------- */

/** Recalculates the student's total of unpaid fines, stores it on their profile and returns it. */
export async function updateOutstandingBalance(studentId) {
  const { data: outstandingBalance, error } = await supabaseClient.rpc('update_outstanding_balance', { p_user_id: studentId });
  if (error) throw error;
  return Number(outstandingBalance);
}

/* ---------------------------------------------------------------------
   4.1 Staff — Create Fine Record
   --------------------------------------------------------------------- */

/** "Select Borrowing Record": all of one student's borrowings (newest first). */
export async function retrieveStudentBorrowingRecords(studentId) {
  const { data: borrowingRecords, error } = await supabaseClient
    .from('borrowings')
    .select('id, borrowed_at, due_date, returned_at, borrowing_status, book_items(item_barcode, books(title))')
    .eq('user_id', studentId)
    .order('borrowed_at', { ascending: false });
  if (error) throw error;
  return borrowingRecords;
}

/** Decision "Valid Details?" (4.1 Staff). Returns { fieldName: message } — empty when valid. */
export function validatePenaltyDetails(penaltyDetails) {
  const validationErrors = {};
  if (!penaltyDetails.borrowing_id) validationErrors.borrowing_id = 'Select a borrowing record.';
  if (!FINE_TYPE_LABELS[penaltyDetails.fine_type]) validationErrors.fine_type = 'Choose a penalty type.';
  if (!isValidMoneyAmount(penaltyDetails.fine_amount)) validationErrors.fine_amount = `Enter an amount between 0.01 and ${MAXIMUM_FINE_AMOUNT}.00 (2 decimal places).`;
  if ((penaltyDetails.fine_reason || '').trim().length < 5) validationErrors.fine_reason = 'Describe the penalty (at least 5 characters).';
  return validationErrors;
}

/** "Create Fine Record". */
export async function createFineRecord(studentId, penaltyDetails) {
  const { data: newFineId, error } = await supabaseClient.rpc('create_fine_record', {
    p_user_id: studentId,
    p_borrowing_id: penaltyDetails.borrowing_id,
    p_fine_type: penaltyDetails.fine_type,
    p_fine_amount: Number(penaltyDetails.fine_amount),
    p_fine_reason: penaltyDetails.fine_reason,
  });
  if (error) throw error;
  return newFineId;
}

/* ---------------------------------------------------------------------
   4.2 — View records
   --------------------------------------------------------------------- */

const FINE_FIELDS = 'id, user_id, fine_type, fine_amount, fine_reason, fine_status, issued_at, paid_at, borrowings(due_date, book_items(item_barcode, books(title)))';
const PAYMENT_REQUEST_FIELDS = 'id, fine_id, user_id, payment_amount, payment_method, payment_reference, payment_date, request_status, reviewed_at, created_at';

/** 4.2 Student: "Retrieve Own Fine and Payment Records" (+ the stored outstanding balance). */
export async function retrieveOwnFineAndPaymentRecords(userId) {
  const { data: fines, error: finesError } = await supabaseClient
    .from('fines').select(FINE_FIELDS).eq('user_id', userId).order('issued_at', { ascending: false });
  if (finesError) throw finesError;

  const { data: paymentRequests, error: requestsError } = await supabaseClient
    .from('payment_requests').select(PAYMENT_REQUEST_FIELDS).eq('user_id', userId).order('created_at', { ascending: false });
  if (requestsError) throw requestsError;

  const { data: profile, error: profileError } = await supabaseClient
    .from('profiles').select('outstanding_fine_balance').eq('id', userId).single();
  if (profileError) throw profileError;

  return { fines, paymentRequests, outstandingBalance: Number(profile.outstanding_fine_balance) };
}

/** 4.2 Staff / 4.5 Staff: "Retrieve (All) Fine and Payment Records" for every student. */
export async function retrieveFineAndPaymentRecords() {
  const { data: fines, error: finesError } = await supabaseClient
    .from('fines')
    .select(`${FINE_FIELDS}, profiles!fines_user_id_fkey(full_name, library_identifier, outstanding_fine_balance)`)
    .order('issued_at', { ascending: false });
  if (finesError) throw finesError;

  const { data: paymentRequests, error: requestsError } = await supabaseClient
    .from('payment_requests').select(PAYMENT_REQUEST_FIELDS).order('created_at', { ascending: false });
  if (requestsError) throw requestsError;

  return { fines, paymentRequests };
}
export const retrieveAllFineAndPaymentRecords = retrieveFineAndPaymentRecords;

/** The pending payment request for one fine, or null. */
export function findPendingPaymentRequest(paymentRequests, fineId) {
  for (const paymentRequest of paymentRequests) {
    if (paymentRequest.fine_id === fineId && paymentRequest.request_status === 'pending') return paymentRequest;
  }
  return null;
}

/** Payment status shown for a fine: Paid / Waived / Payment pending / Unpaid. */
export function getFinePaymentStatus(fine, paymentRequests) {
  if (fine.fine_status !== 'unpaid') return fine.fine_status;
  if (findPendingPaymentRequest(paymentRequests, fine.id)) return 'pending';
  return 'unpaid';
}

/* ---------------------------------------------------------------------
   4.1 Student — Pay a fine (SIMULATED payment: no real money moves)
   --------------------------------------------------------------------- */

/**
 * Pay → the database makes a mock transaction reference (e.g. SIM-20261130-4F9A1C),
 * sets the fine to Paid and updates the outstanding balance.
 * Returns the receipt: { payment_reference, payment_amount, payment_method, paid_at, fine_type, fine_reason, outstanding_balance }
 */
export async function payFine(fineId, paymentMethod) {
  const { data, error } = await supabaseClient.rpc('pay_fine', { p_fine_id: fineId, p_payment_method: paymentMethod });
  if (error) throw error;
  return data;
}

/* ---------------------------------------------------------------------
   4.3 / 4.4 Staff — Edit or delete a fine
   --------------------------------------------------------------------- */

/** Decision "Valid Changes?" (4.3 Staff). Returns { fieldName: message } — empty when valid. */
export function validateFineChanges(fineChanges, fine, pendingPaymentRequest) {
  const validationErrors = {};
  if (!isValidMoneyAmount(fineChanges.fine_amount)) {
    validationErrors.fine_amount = `Enter an amount between 0.01 and ${MAXIMUM_FINE_AMOUNT}.00 (2 decimal places).`;
  }
  if (!FINE_STATUS_OPTIONS.includes(fineChanges.fine_status)) validationErrors.fine_status = 'Choose Unpaid, Paid or Waived.';

  const isAmountChanged = Number(fineChanges.fine_amount) !== Number(fine.fine_amount);
  if (pendingPaymentRequest && isAmountChanged) {
    validationErrors.fine_amount = 'A payment request is pending for this fine. Set the payment status first, then change the amount.';
  }
  if (!isAmountChanged && fineChanges.fine_status === fine.fine_status) {
    validationErrors.fine_status = 'Nothing was changed.';
  }
  return validationErrors;
}

/** "Update Fine Record" (4.3 Staff). A pending payment request follows the new status (Paid → approved, Waived → rejected). */
export async function updateFineRecord(fineId, fineChanges) {
  const { data, error } = await supabaseClient.rpc('update_fine_record', {
    p_fine_id: fineId,
    p_fine_amount: Number(fineChanges.fine_amount),
    p_fine_status: fineChanges.fine_status,
  });
  if (error) throw error;
  return data;
}

/** "Delete Fine Record" (4.4 Staff). Its payment requests are deleted with it. */
export async function deleteFineRecord(fineId) {
  const { error } = await supabaseClient.from('fines').delete().eq('id', fineId);
  if (error) throw error;
}

/* ---------------------------------------------------------------------
   4.5 Staff — Generate Fine Report
   --------------------------------------------------------------------- */

/**
 * "Calculate Total Fine Amount" → "Calculate Paid and Outstanding Amounts" → "Generate Fine Report".
 * Returns the totals and one summary row per student.
 */
export function calculateFineReport(fines, paymentRequests) {
  // Calculate Total Fine Amount
  let totalFineAmount = 0;
  for (const fine of fines) {
    totalFineAmount += Number(fine.fine_amount);
  }

  // Calculate Paid and Outstanding Amounts (waived fines are neither paid nor outstanding)
  let paidAmount = 0;
  let outstandingAmount = 0;
  let waivedAmount = 0;
  for (const fine of fines) {
    if (fine.fine_status === 'paid') paidAmount += Number(fine.fine_amount);
    else if (fine.fine_status === 'unpaid') outstandingAmount += Number(fine.fine_amount);
    else waivedAmount += Number(fine.fine_amount);
  }

  let pendingPaymentAmount = 0;
  for (const paymentRequest of paymentRequests) {
    if (paymentRequest.request_status === 'pending') pendingPaymentAmount += Number(paymentRequest.payment_amount);
  }

  // Generate Fine Report: one row per student
  const rowsByStudent = {};
  for (const fine of fines) {
    const studentKey = fine.user_id;
    if (!rowsByStudent[studentKey]) {
      rowsByStudent[studentKey] = {
        studentName: fine.profiles.full_name, studentIdentifier: fine.profiles.library_identifier,
        fineCount: 0, totalAmount: 0, paidAmount: 0, outstandingAmount: 0,
      };
    }
    const studentRow = rowsByStudent[studentKey];
    studentRow.fineCount += 1;
    studentRow.totalAmount += Number(fine.fine_amount);
    if (fine.fine_status === 'paid') studentRow.paidAmount += Number(fine.fine_amount);
    if (fine.fine_status === 'unpaid') studentRow.outstandingAmount += Number(fine.fine_amount);
  }
  const studentRows = Object.values(rowsByStudent).sort((firstRow, secondRow) => secondRow.outstandingAmount - firstRow.outstandingAmount);

  return {
    generatedAt: new Date().toISOString(),
    fineCount: fines.length,
    totalFineAmount, paidAmount, outstandingAmount, waivedAmount, pendingPaymentAmount,
    studentRows,
  };
}

/* ---------------------------------------------------------------------
   Student Fine Report — personal summary + "Report Issue" on a fine (dispute)
   Student: Select Fine → Report Issue → Choose Reason + Explain → Valid? → Save report (Pending Review)
   Staff:   Open Fine reports → Select Report → Set Resolved / Rejected + Reply → Save
   --------------------------------------------------------------------- */

export const FINE_REPORT_REASONS = {
  already_returned: 'I returned the book on time',
  wrong_amount: 'The amount is wrong',
  not_my_fine: 'This is not my fine',
  damaged_before_loan: 'The damage was there before I borrowed it',
  already_paid: 'I already paid this fine',
  other: 'Other reason',
};
export const FINE_REPORT_STATUS_LABELS = { pending: 'Pending review', resolved: 'Resolved', rejected: 'Rejected' };
const FINE_REPORT_FIELDS = 'id, fine_id, user_id, report_reason, report_description, report_status, staff_response, created_at, updated_at';

/** Totals for one student's summary bar. Same rule as the staff fine report: paid, unpaid, and everything else (waived / cancelled) as waived. */
export function calculateStudentFineSummary(fines) {
  const fineSummary = { totalUnpaid: 0, totalPaid: 0, totalWaived: 0 };
  for (const fine of fines) {
    if (fine.fine_status === 'unpaid') fineSummary.totalUnpaid += Number(fine.fine_amount);
    else if (fine.fine_status === 'paid') fineSummary.totalPaid += Number(fine.fine_amount);
    else fineSummary.totalWaived += Number(fine.fine_amount);
  }
  return fineSummary;
}

/** The report on this fine that is still waiting for staff, or null. */
export function findPendingFineReport(fineReports, fineId) {
  return fineReports.find((fineReport) => fineReport.fine_id === fineId && fineReport.report_status === 'pending') || null;
}

/** Decision "Valid report?". Returns { fieldName: message } — empty when valid. */
export function validateFineReport(reportDetails) {
  const validationErrors = {};
  if (!FINE_REPORT_REASONS[reportDetails.report_reason]) validationErrors.report_reason = 'Choose a reason.';
  const descriptionLength = (reportDetails.report_description || '').trim().length;
  if (descriptionLength < 10 || descriptionLength > 500) validationErrors.report_description = 'Explain the problem in 10 to 500 characters.';
  return validationErrors;
}

/** Student: save the report (status Pending review). Row Level Security only allows reports on the student's own fines. */
export async function submitFineReport(userId, fineId, reportDetails) {
  const { error } = await supabaseClient.from('fine_reports').insert({
    fine_id: fineId, user_id: userId,
    report_reason: reportDetails.report_reason, report_description: reportDetails.report_description.trim(),
  });
  if (error?.code === '23505') throw new Error('You already have a report under review for this fine.');
  if (error) throw error;
}

/** Student: their own reports, newest first. */
export async function retrieveOwnFineReports(userId) {
  const { data: fineReports, error } = await supabaseClient
    .from('fine_reports').select(FINE_REPORT_FIELDS).eq('user_id', userId).order('created_at', { ascending: false });
  if (error) throw error;
  return fineReports;
}

/** Staff: every report with the student and the fine it is about, newest first. */
export async function retrieveAllFineReports() {
  const { data: fineReports, error } = await supabaseClient
    .from('fine_reports')
    .select(`${FINE_REPORT_FIELDS}, profiles(full_name, library_identifier), fines(id, fine_type, fine_amount, fine_reason, fine_status, issued_at)`)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return fineReports;
}

/** Staff: set Resolved / Rejected (or back to Pending) with a reply to the student. */
export async function answerFineReport(reportId, reportStatus, staffResponse) {
  const { data: updatedReports, error } = await supabaseClient
    .from('fine_reports').update({ report_status: reportStatus, staff_response: staffResponse || null }).eq('id', reportId).select('id');
  if (error) throw error;
  // supabase-js returns no error when nothing matched, e.g. the report was deleted meanwhile
  if (!updatedReports?.length) throw new Error('This report no longer exists.');
}

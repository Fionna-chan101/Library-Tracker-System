/**
 * Small UI helpers shared by every page:
 * formatting, status badges, toasts, modals, loading buttons and error messages.
 */
import { LIBRARY_TIME_ZONE, supabaseClient } from '../../config/supabase-config.js';

/* ---------------- Text & formatting ---------------- */

/** Escape user-provided text before putting it inside innerHTML (prevents XSS). */
export function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll("'", '&#39;');
}

export function formatDate(value) {
  if (!value) return '—';
  // Plain "YYYY-MM-DD" dates are treated as calendar dates (no time-zone shift)
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00`) : new Date(value);
  const options = { day: 'numeric', month: 'short', year: 'numeric' };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) options.timeZone = LIBRARY_TIME_ZONE;
  return date.toLocaleDateString('en-MY', options);
}

export function formatDateTime(value) {
  if (!value) return '—';
  return new Date(value).toLocaleString('en-MY', {
    day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: LIBRARY_TIME_ZONE,
  });
}

export function formatTime(value) {
  return new Date(value).toLocaleTimeString('en-MY', { hour: 'numeric', minute: '2-digit', timeZone: LIBRARY_TIME_ZONE });
}

export function formatCurrency(amount, currencyCode = 'RM') {
  return `${currencyCode} ${Number(amount || 0).toFixed(2)}`;
}

/** "checked_out" → "Checked out" */
export function formatStatusLabel(status) {
  if (!status) return '';
  const text = String(status).replaceAll('_', ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function getInitials(fullName) {
  return String(fullName || '?').trim().split(/\s+/).slice(0, 2).map((namePart) => namePart[0]).join('').toUpperCase();
}

/* ---------------- Dates in library time (Malaysia) ---------------- */

/** Today's date in the library's time zone as "YYYY-MM-DD". */
export function getLibraryTodayDateString(offsetDays = 0) {
  const date = new Date(Date.now() + offsetDays * 86400000);
  return date.toLocaleDateString('en-CA', { timeZone: LIBRARY_TIME_ZONE }); // en-CA gives YYYY-MM-DD
}

/** Whole days between two "YYYY-MM-DD" strings (end − start). */
export function getDayDifference(startDateString, endDateString) {
  const startDate = new Date(`${startDateString}T00:00:00Z`);
  const endDate = new Date(`${endDateString}T00:00:00Z`);
  return Math.round((endDate - startDate) / 86400000);
}

/** Convert a library-local date + hour into a real ISO timestamp (Malaysia is UTC+8, no daylight saving). */
export function createLibraryTimestamp(dateString, hour) {
  return new Date(`${dateString}T${String(hour).padStart(2, '0')}:00:00+08:00`).toISOString();
}

/* ---------------- Library policies & fine calculator ---------------- */

let cachedLibraryPolicies = null;

/** Loan / fine / booking rules stored in the library_policies table (read once per page). */
export async function fetchLibraryPolicies() {
  if (cachedLibraryPolicies) return cachedLibraryPolicies;
  const { data, error } = await supabaseClient.from('library_policies').select('*').eq('id', 1).single();
  if (error) throw error;
  cachedLibraryPolicies = data;
  return data;
}

/**
 * Automatic overdue fine (same formula as the database function calculate_overdue_fine):
 * days late × fine per day, capped at the maximum fine per item.
 */
export function calculateOverdueFine(dueDateString, returnDateString, libraryPolicies) {
  const daysLate = Math.max(0, getDayDifference(dueDateString, returnDateString));
  const uncappedAmount = daysLate * Number(libraryPolicies.overdue_fine_per_day);
  const fineAmount = Math.min(uncappedAmount, Number(libraryPolicies.maximum_fine_per_item));
  return { daysLate, fineAmount, isCapped: uncappedAmount > fineAmount };
}

/* ---------------- Status badges ---------------- */

const STATUS_BADGE_VARIANTS = {
  available: 'is-success', active: 'is-success', paid: 'is-success', confirmed: 'is-success', returned: 'is-success',
  registered: 'is-success', fulfilled: 'is-success', resolved: 'is-success', approved: 'is-success', purchased: 'is-success',
  successful: 'is-success', scheduled: 'is-success', attended: 'is-success',
  borrowed: 'is-warning', waiting: 'is-warning', pending: 'is-warning', on_hold: 'is-warning', open: 'is-warning',
  maintenance: 'is-warning', due_soon: 'is-warning', suspended: 'is-warning', partly_booked: 'is-warning',
  overdue: 'is-danger', unpaid: 'is-danger', cancelled: 'is-danger', damaged: 'is-danger', lost: 'is-danger',
  expired: 'is-danger', rejected: 'is-danger', closed: 'is-danger', failed: 'is-danger', full: 'is-danger',
  archived: 'is-neutral', waived: 'is-neutral', completed: 'is-neutral', dismissed: 'is-neutral',
};

export function createStatusBadge(status, labelOverride) {
  const variantClass = STATUS_BADGE_VARIANTS[status] || '';
  return `<span class="status-badge ${variantClass}">${escapeHtml(labelOverride || formatStatusLabel(status))}</span>`;
}

/** Work out the live status of a borrowing (overdue / due soon / borrowed / returned). */
export function getBorrowingDisplayStatus(borrowing) {
  if (borrowing.borrowing_status !== 'borrowed') return borrowing.borrowing_status;
  const daysUntilDue = getDayDifference(getLibraryTodayDateString(), borrowing.due_date);
  if (daysUntilDue < 0) return 'overdue';
  if (daysUntilDue <= 3) return 'due_soon';
  return 'borrowed';
}

/* ---------------- Icons ---------------- */

/** Turn every <i data-lucide="name"> into an SVG icon (Lucide is loaded from the CDN). */
export function refreshIcons() {
  if (window.lucide) window.lucide.createIcons({ attrs: { 'aria-hidden': 'true', 'stroke-width': 2 } });
}

export function icon(iconName) {
  return `<i data-lucide="${iconName}"></i>`;
}

/* ---------------- Toast notifications ---------------- */

function getToastRegion() {
  let toastRegion = document.querySelector('.toast-region');
  if (!toastRegion) {
    toastRegion = document.createElement('div');
    toastRegion.className = 'toast-region';
    toastRegion.setAttribute('role', 'status');
    toastRegion.setAttribute('aria-live', 'polite');
    document.body.appendChild(toastRegion);
  }
  return toastRegion;
}

/** type: 'success' | 'error' | 'warning' | 'information' */
export function showToast(message, type = 'success', durationMilliseconds = 4500) {
  const toastIcons = { success: 'circle-check', error: 'circle-alert', warning: 'triangle-alert', information: 'info' };
  const toastElement = document.createElement('div');
  toastElement.className = `toast is-${type}`;
  toastElement.innerHTML = `${icon(toastIcons[type] || 'info')}<span>${escapeHtml(message)}</span>`;
  getToastRegion().appendChild(toastElement);
  refreshIcons();
  setTimeout(() => toastElement.remove(), durationMilliseconds);
}

/* ---------------- Modal dialog ---------------- */

/**
 * Open an accessible modal. Returns { modalElement, closeModal }.
 * footerHtml is optional; buttons with [data-close-modal] close it.
 */
export function openModal({ title, bodyHtml, footerHtml = '', isWide = false, onClose }) {
  const previouslyFocusedElement = document.activeElement;
  const modalTitleId = `modal-title-${Date.now()}`;
  const backdropElement = document.createElement('div');
  backdropElement.className = 'modal-backdrop';
  backdropElement.innerHTML = `
    <div class="modal-dialog ${isWide ? 'is-wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="${modalTitleId}">
      <div class="modal-header">
        <h2 id="${modalTitleId}">${escapeHtml(title)}</h2>
        <button type="button" class="icon-button" data-close-modal aria-label="Close dialog">${icon('x')}</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
    </div>`;

  function closeModal() {
    backdropElement.remove();
    document.removeEventListener('keydown', handleKeydown);
    document.body.style.overflow = '';
    previouslyFocusedElement?.focus?.();
    onClose?.();
  }
  function handleKeydown(event) {
    if (event.key === 'Escape') closeModal();
    // keep Tab focus inside the dialog
    if (event.key === 'Tab') {
      const focusableElements = backdropElement.querySelectorAll('button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])');
      const firstElement = focusableElements[0];
      const lastElement = focusableElements[focusableElements.length - 1];
      if (event.shiftKey && document.activeElement === firstElement) { event.preventDefault(); lastElement.focus(); }
      else if (!event.shiftKey && document.activeElement === lastElement) { event.preventDefault(); firstElement.focus(); }
    }
  }

  backdropElement.addEventListener('click', (event) => {
    if (event.target === backdropElement || event.target.closest('[data-close-modal]')) closeModal();
  });
  document.addEventListener('keydown', handleKeydown);
  document.body.style.overflow = 'hidden';
  document.body.appendChild(backdropElement);
  refreshIcons();

  const firstInput = backdropElement.querySelector('.modal-body input, .modal-body select, .modal-body textarea');
  (firstInput || backdropElement.querySelector('[data-close-modal]')).focus();
  return { modalElement: backdropElement, closeModal };
}

/** Promise-based confirm dialog. Resolves true when the user confirms. */
export function confirmAction({ title = 'Are you sure?', message, confirmLabel = 'Confirm', isDanger = false }) {
  return new Promise((resolve) => {
    let isConfirmed = false;
    const { modalElement, closeModal } = openModal({
      title,
      bodyHtml: `<p>${escapeHtml(message)}</p>`,
      footerHtml: `
        <button type="button" class="button button-secondary" data-close-modal>Cancel</button>
        <button type="button" class="button ${isDanger ? 'button-danger' : 'button-primary'}" data-confirm-action>${escapeHtml(confirmLabel)}</button>`,
      onClose: () => resolve(isConfirmed),
    });
    modalElement.querySelector('[data-confirm-action]').addEventListener('click', () => { isConfirmed = true; closeModal(); });
  });
}

/* ---------------- Loading & empty states ---------------- */

/** Show a spinner on a button while an async task runs. */
export function setButtonLoading(buttonElement, isLoading, loadingText = 'Please wait…') {
  if (!buttonElement) return;
  if (isLoading) {
    buttonElement.dataset.originalHtml = buttonElement.innerHTML;
    buttonElement.disabled = true;
    buttonElement.setAttribute('aria-busy', 'true');
    buttonElement.innerHTML = `<span class="button-spinner" aria-hidden="true"></span>${escapeHtml(loadingText)}`;
  } else {
    buttonElement.disabled = false;
    buttonElement.removeAttribute('aria-busy');
    if (buttonElement.dataset.originalHtml) buttonElement.innerHTML = buttonElement.dataset.originalHtml;
    refreshIcons();
  }
}

export function renderLoadingState(message = 'Loading…') {
  return `<div class="loading-state" role="status"><span class="button-spinner" aria-hidden="true"></span>${escapeHtml(message)}</div>`;
}

export function renderEmptyState({ iconName = 'inbox', title, message = '', actionHtml = '' }) {
  return `
    <div class="empty-state">
      <div class="empty-state-icon">${icon(iconName)}</div>
      <h3>${escapeHtml(title)}</h3>
      ${message ? `<p>${escapeHtml(message)}</p>` : ''}
      ${actionHtml}
    </div>`;
}

/* ---------------- Errors ---------------- */

/** Turn Supabase / network errors into a friendly sentence. */
export function getErrorMessage(error) {
  const rawMessage = error?.message || String(error || 'Something went wrong.');
  if (/Failed to fetch|NetworkError/i.test(rawMessage)) return 'Cannot reach the server. Please check your internet connection.';
  if (/JWT|not authenticated/i.test(rawMessage)) return 'Your session has expired. Please sign in again.';
  if (/rate limit/i.test(rawMessage)) return 'Too many requests in a short time. Please wait a few minutes and try again.';
  if (/duplicate key/i.test(rawMessage)) return 'That record already exists.';
  if (/row-level security|permission denied/i.test(rawMessage)) return 'You do not have permission to do that.';
  if (/violates foreign key/i.test(rawMessage)) return 'This record is still linked to other records, so it cannot be removed.';
  return rawMessage;
}

/* ---------------- Misc ---------------- */

export function debounce(callback, waitMilliseconds = 300) {
  let timeoutId;
  return (...callbackArguments) => {
    clearTimeout(timeoutId);
    timeoutId = setTimeout(() => callback(...callbackArguments), waitMilliseconds);
  };
}

/** Read every named field of a form into a plain object (trimmed strings). */
export function getFormValues(formElement) {
  const formValues = {};
  new FormData(formElement).forEach((value, key) => { formValues[key] = typeof value === 'string' ? value.trim() : value; });
  return formValues;
}

/** Simple tab switching for elements with [role="tab"] + aria-controls. */
export function setupTabs(tabListElement, onTabChange) {
  const tabButtons = [...tabListElement.querySelectorAll('[role="tab"]')];
  function selectTab(selectedButton) {
    tabButtons.forEach((tabButton) => {
      const isSelected = tabButton === selectedButton;
      tabButton.setAttribute('aria-selected', String(isSelected));
      tabButton.tabIndex = isSelected ? 0 : -1;
      const panelElement = document.getElementById(tabButton.getAttribute('aria-controls'));
      if (panelElement) panelElement.hidden = !isSelected;
    });
    onTabChange?.(selectedButton.dataset.tabKey);
  }
  tabButtons.forEach((tabButton, tabIndex) => {
    tabButton.addEventListener('click', () => selectTab(tabButton));
    tabButton.addEventListener('keydown', (event) => {
      if (!['ArrowRight', 'ArrowLeft'].includes(event.key)) return;
      const nextIndex = (tabIndex + (event.key === 'ArrowRight' ? 1 : -1) + tabButtons.length) % tabButtons.length;
      tabButtons[nextIndex].focus();
      selectTab(tabButtons[nextIndex]);
    });
  });
  return { selectTab };
}

/* ---------------- <input type="datetime-local"> in library time ---------------- */

/** ISO timestamp → "YYYY-MM-DDTHH:mm" in Malaysia time (for datetime-local inputs) */
export function toLibraryDateTimeInputValue(isoTimestamp) {
  if (!isoTimestamp) return '';
  const localParts = new Date(isoTimestamp).toLocaleString('sv-SE', { timeZone: LIBRARY_TIME_ZONE }); // "2026-11-27 10:00:00"
  return localParts.slice(0, 16).replace(' ', 'T');
}

/** "YYYY-MM-DDTHH:mm" typed in Malaysia time → ISO timestamp */
export function fromLibraryDateTimeInputValue(inputValue) {
  return new Date(`${inputValue}:00+08:00`).toISOString();
}

/** Hour (0–23) of a timestamp in library time */
export function getLibraryHour(isoTimestamp) {
  return Number(new Date(isoTimestamp).toLocaleString('en-GB', { hour: '2-digit', hour12: false, timeZone: LIBRARY_TIME_ZONE }));
}

/* ---------------- Flowchart loops: wait for the next form submission ---------------- */

/**
 * Lets a flowchart loop be written as a real while-loop:
 *   const formWaiter = createFormSubmissionWaiter(formElement);
 *   while (true) {
 *     const enteredDetails = await formWaiter.nextSubmission(); // ← input step (parallelogram)
 *     if (enteredDetails === null) break;                        // form closed → End
 *     if (!valid) { showError(); continue; }                     // ← backward arrow to the input step
 *     ...
 *   }
 * nextSubmission() resolves with the form values on submit, or null after cancel().
 */
export function createFormSubmissionWaiter(formElement) {
  let resolvePendingSubmission = null;
  let isCancelled = false;
  formElement.addEventListener('submit', (event) => {
    event.preventDefault();
    if (resolvePendingSubmission) {
      const resolve = resolvePendingSubmission;
      resolvePendingSubmission = null;
      resolve(getFormValues(formElement));
    }
  });
  return {
    nextSubmission() {
      if (isCancelled) return Promise.resolve(null);
      return new Promise((resolve) => { resolvePendingSubmission = resolve; });
    },
    /** Stop waiting for good (e.g. the modal was closed). */
    cancel() {
      isCancelled = true;
      if (resolvePendingSubmission) { resolvePendingSubmission(null); resolvePendingSubmission = null; }
    },
    /** End only the current wait (e.g. a Cancel button on a form that can be opened again). */
    cancelPendingSubmission() {
      if (resolvePendingSubmission) { resolvePendingSubmission(null); resolvePendingSubmission = null; }
    },
  };
}

/** Wait for one of several buttons (e.g. Yes / No of a decision diamond). Resolves with the clicked button's data-answer. */
export function waitForAnswerButton(containerElement) {
  return new Promise((resolve) => {
    containerElement.addEventListener('click', function handleAnswerClick(event) {
      const answerButton = event.target.closest('[data-answer]');
      if (!answerButton) return;
      containerElement.removeEventListener('click', handleAnswerClick);
      resolve(answerButton.dataset.answer);
    });
  });
}

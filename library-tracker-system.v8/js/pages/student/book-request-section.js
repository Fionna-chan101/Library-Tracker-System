/**
 * Module 2 — "Book Request" and "Report Issue" tabs of the Catalog page:
 * book acquisition requests (flowchart 2.1 Student, with Google Books autofill) and the student's item error reports.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { ERROR_REPORT_CATEGORIES } from '../../core/catalog-helpers.js';
import { fetchBookMetadataByIsbn, isValidIsbn, normaliseIsbn } from '../../core/google-books-service.js';
import { showFieldValidationErrors } from '../../core/user-account-service.js';
import {
  confirmAction, createStatusBadge, escapeHtml, formatDate, getErrorMessage, getFormValues, icon, refreshIcons,
  renderEmptyState, renderLoadingState, setButtonLoading, showToast,
} from '../../core/user-interface-helpers.js';

/** The "Book Request" and "Report Issue" tabs of the Catalog page. */
export function startBookRequestSection(userProfile) {
  const requestsListElement = document.getElementById('my-requests-list');
  const reportsListElement = document.getElementById('my-reports-list');

  /* ---------- My acquisition requests ---------- */
  async function loadMyRequests() {
    requestsListElement.innerHTML = renderLoadingState();
    const { data, error } = await supabaseClient.from('acquisition_requests').select('*').eq('user_id', userProfile.id).order('created_at', { ascending: false });
    if (error) { requestsListElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); return refreshIcons(); }
    requestsListElement.innerHTML = data.length ? `<ul class="item-list">${data.map((acquisitionRequest) => `
      <li class="item-list-row" style="align-items:flex-start">
        <span class="item-list-icon">${icon('book-plus')}</span>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(acquisitionRequest.title)}</p>
          <p class="item-list-meta">${escapeHtml(acquisitionRequest.authors || '')}${acquisitionRequest.isbn ? ` · ISBN ${escapeHtml(acquisitionRequest.isbn)}` : ''} · ${formatDate(acquisitionRequest.created_at)}</p>
          ${acquisitionRequest.staff_response ? `<p class="item-list-meta"><strong>Library reply:</strong> ${escapeHtml(acquisitionRequest.staff_response)}</p>` : ''}
        </div>
        <div class="stack" style="gap:0.4rem;align-items:flex-end">
          ${createStatusBadge(acquisitionRequest.request_status)}
          ${acquisitionRequest.request_status === 'pending' ? `<button class="button button-ghost button-small" data-delete-request="${acquisitionRequest.id}">Withdraw</button>` : ''}
        </div>
      </li>`).join('')}</ul>`
      : renderEmptyState({ iconName: 'book-plus', title: 'No requests yet', message: "Can't find a book? Request it with the form." });
    refreshIcons();
  }

  requestsListElement.addEventListener('click', async (event) => {
    const deleteButton = event.target.closest('[data-delete-request]');
    if (!deleteButton) return;
    if (!(await confirmAction({ title: 'Withdraw request?', message: 'The library will no longer see this request.', confirmLabel: 'Withdraw', isDanger: true }))) return;
    const { error } = await supabaseClient.from('acquisition_requests').delete().eq('id', deleteButton.dataset.deleteRequest);
    if (error) return showToast(getErrorMessage(error), 'error');
    showToast('Request withdrawn.', 'information');
    loadMyRequests();
  });

  /* ---------- Google Books autofill ---------- */
  document.getElementById('request-isbn-lookup-button').addEventListener('click', async (event) => {
    const lookupButton = event.currentTarget;
    setButtonLoading(lookupButton, true, 'Looking up…');
    try {
      const bookMetadata = await fetchBookMetadataByIsbn(document.getElementById('request-isbn-input').value);
      if (!bookMetadata) throw new Error('No book found for that ISBN. Please type the details instead.');
      document.getElementById('request-title-input').value = bookMetadata.title;
      document.getElementById('request-authors-input').value = bookMetadata.authors;
      showToast('Details filled in from Google Books.');
    } catch (lookupError) {
      showToast(getErrorMessage(lookupError), 'error');
    } finally {
      setButtonLoading(lookupButton, false);
    }
  });

  /* =====================================================================
     Flowchart 2.1 Student — Book Acquisition Request
     Student Select Catalogue Dashboard → Select "Request a Book" → Select "New Acquisition Request"
     → Displays Book Acquisition Request Form → Enter item details → Validate and check
     → Decision: Book exist in catalog?
         Yes → Display Item exist message → Retrieve exist item → End
         No  → Update purchase request and status → Display "Acquisition request submitted" → End
     ===================================================================== */
  const acquisitionRequestForm = document.getElementById('acquisition-request-form');
  const acquisitionRequestResult = document.getElementById('acquisition-request-result');

  function displayBookAcquisitionRequestForm(prefilledTitle = '') {
    // Output: Displays Book Acquisition Request Form
    acquisitionRequestForm.reset();
    acquisitionRequestForm.hidden = false;
    acquisitionRequestResult.innerHTML = '';
    document.getElementById('request-title-input').value = prefilledTitle;
    document.getElementById('request-isbn-input').focus();
  }
  document.getElementById('new-acquisition-request-button').addEventListener('click', () => displayBookAcquisitionRequestForm());

  /** Decision: Book exist in catalog? — same ISBN, or the same title (ignoring case) */
  async function findExistingCatalogItem(itemDetails) {
    if (itemDetails.isbn) {
      const { data } = await supabaseClient.from('books').select('id, title, authors, shelf_location, book_status')
        .eq('isbn', normaliseIsbn(itemDetails.isbn)).maybeSingle();
      if (data) return data;
    }
    const { data: sameTitleBooks } = await supabaseClient.from('books').select('id, title, authors, shelf_location, book_status')
      .ilike('title', itemDetails.title.replace(/[%_]/g, '')).limit(1);
    return sameTitleBooks?.[0] || null;
  }

  acquisitionRequestForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    // Input: Enter item details
    const itemDetails = getFormValues(acquisitionRequestForm);

    // Step: Validate and check
    const validationErrors = {};
    if (!itemDetails.title || itemDetails.title.length < 2) validationErrors.title = 'Enter the book title.';
    if (!itemDetails.authors || itemDetails.authors.length < 2) validationErrors.authors = "Enter the author's name (required).";
    if (itemDetails.isbn && !isValidIsbn(itemDetails.isbn)) validationErrors.isbn = 'ISBN must have 10 or 13 digits.';
    showFieldValidationErrors(acquisitionRequestForm, validationErrors);
    if (Object.keys(validationErrors).length) return;

    const submitButton = document.getElementById('submit-request-button');
    setButtonLoading(submitButton, true, 'Checking catalog…');
    try {
      // Step: Decision - Book exist in catalog?
      const existingItem = await findExistingCatalogItem(itemDetails);
      if (existingItem) {
        // Yes → Display Item exist message → Retrieve exist item → End
        acquisitionRequestForm.hidden = true;
        acquisitionRequestResult.innerHTML = `
          <div class="notice is-warning">${icon('info')}<div>
            <p><strong>This item already exists in the catalog.</strong></p>
            <p>${escapeHtml(existingItem.title)}${existingItem.authors ? ` — ${escapeHtml(existingItem.authors)}` : ''}</p>
            <p>Shelf: ${escapeHtml(existingItem.shelf_location || 'ask at the counter')}${existingItem.book_status === 'archived' ? ' (archived — ask staff)' : ''}</p>
            <a class="button button-secondary button-small" style="margin-top:0.5rem" href="../shared/catalog.html?search=${encodeURIComponent(existingItem.title)}">${icon('search')} View item in catalog</a>
          </div></div>`;
        refreshIcons();
        showToast('Item exists in the catalog.', 'information');
        return;
      }

      // No → Update purchase request and status (status starts as "pending")
      const { error } = await supabaseClient.from('acquisition_requests').insert({
        user_id: userProfile.id,
        isbn: itemDetails.isbn ? normaliseIsbn(itemDetails.isbn) : null,
        title: itemDetails.title,
        authors: itemDetails.authors,
        request_reason: itemDetails.request_reason || null,
        request_status: 'pending',
      });
      if (error) throw error;

      // Output: Display "Acquisition request submitted" → End
      acquisitionRequestForm.hidden = true;
      acquisitionRequestResult.innerHTML = `<div class="notice is-success">${icon('circle-check')}<p><strong>Acquisition request submitted.</strong> You'll see the library's reply in "My requests".</p></div>`;
      refreshIcons();
      showToast('Acquisition request submitted.');
      loadMyRequests();
    } catch (requestError) {
      showToast(getErrorMessage(requestError), 'error');
    } finally {
      setButtonLoading(submitButton, false);
    }
  });

  /* ---------- My error reports ---------- */
  async function loadMyReports() {
    reportsListElement.innerHTML = renderLoadingState();
    const { data, error } = await supabaseClient.from('item_error_reports').select('*, books(title)').eq('user_id', userProfile.id).order('created_at', { ascending: false });
    if (error) { reportsListElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); return refreshIcons(); }
    reportsListElement.innerHTML = data.length ? `<ul class="item-list">${data.map((errorReport) => `
      <li class="item-list-row" style="align-items:flex-start">
        <span class="item-list-icon">${icon('flag')}</span>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(errorReport.books?.title || 'General report')} — ${escapeHtml(ERROR_REPORT_CATEGORIES[errorReport.report_category])}</p>
          <p class="item-list-meta">${escapeHtml(errorReport.report_description)} · ${formatDate(errorReport.created_at)}</p>
          ${errorReport.staff_response ? `<p class="item-list-meta"><strong>Library reply:</strong> ${escapeHtml(errorReport.staff_response)}</p>` : ''}
        </div>
        ${createStatusBadge(errorReport.report_status)}
      </li>`).join('')}</ul>`
      : renderEmptyState({ iconName: 'flag', title: 'No reports', message: 'Spot a problem with a book? Open it under Browse and choose "Report Error".' });
    refreshIcons();
  }

  refreshIcons();
  loadMyRequests();
  loadMyReports();

  // Arrived from the catalog's "Request a Book" / "Acquisition Request" button → open the form straight away
  const requestUrlParameters = new URLSearchParams(window.location.search);
  if (requestUrlParameters.get('new')) displayBookAcquisitionRequestForm(requestUrlParameters.get('title') || '');

  // Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
  subscribeToTableChanges({ channelName: 'my-requests', tableNames: ['acquisition_requests', 'item_error_reports'], onChange: () => Promise.all([loadMyRequests(), loadMyReports()]) });
}

/**
 * Module 2 — Catalogue Dashboard (catalog search). Implements:
 *   2.2 Student  Search: Select filter and enter keywords → Retrieve item details → Any matching item found?
 *                  Yes → Display list of matching books with details → Select specific item → Display item details → End
 *                  No  → Display "No results found" → Acquisition Request button → End
 *   2.3 Student  Report Error/ Feedback: Display Item Error Report modal → [loop] Enter details and Submit
 *                  → Feedback form complete? No → Display describe error message → back | Yes → Update report → message
 *   2.1 Student  Book Request tab, 2.4 Student Saved List tab (see student/book-request-section.js, saved-list-section.js)
 * Students: save books, reserve (flowchart 3.1 Student: Search and Select Book → reserveBookFlow), report an error.
 * Staff: see every copy's barcode/status and jump to the inventory editor.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { reserveBookFlow } from '../../modules/module-3-borrowing-and-reservations.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { showFieldValidationErrors } from '../../core/user-account-service.js';
import { startBookRequestSection } from '../student/book-request-section.js';
import { startSavedListSection } from '../student/saved-list-section.js';
import {
  addBookToWishlist, BOOK_FIELDS_WITH_COPIES, cleanSearchText, ERROR_REPORT_CATEGORIES, fetchWishlistBookIds,
  getAvailabilitySummary, removeBookFromWishlist, renderAvailabilityBadge, renderBookCover,
} from '../../core/catalog-helpers.js';
import {
  createStatusBadge, debounce, fetchLibraryPolicies, escapeHtml, getErrorMessage, icon, openModal, refreshIcons,
  renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast, createFormSubmissionWaiter,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadCatalogHistory } from '../../core/history-sources.js';

const userProfile = await startProtectedPage({ activePageKey: 'catalog', pageTitle: 'Catalog' });
const isStaffUser = isStaffProfile(userProfile);

// Students get the Saved List, Book Request and Report Issue tabs on this page
if (!isStaffUser) {
  const { selectTab } = setupTabs(document.getElementById('catalog-tabs'));
  const savedListTab = document.getElementById('saved-list-tab');
  document.getElementById('catalog-tabs').hidden = false;
  document.getElementById('saved-list-button').hidden = false;
  document.getElementById('saved-list-button').addEventListener('click', () => selectTab(savedListTab));
  document.getElementById('report-from-catalog-button').addEventListener('click', () => selectTab(document.getElementById('browse-tab')));
  const openTabKey = new URLSearchParams(window.location.search).get('tab');
  if (openTabKey === 'saved') selectTab(savedListTab);
  if (openTabKey === 'request') selectTab(document.getElementById('book-request-tab'));
  if (openTabKey === 'report') selectTab(document.getElementById('report-issue-tab'));
  startSavedListSection(userProfile);
  startBookRequestSection(userProfile);
}

const searchInput = document.getElementById('catalog-search-input');
const categorySelect = document.getElementById('category-filter-select');
const availabilitySelect = document.getElementById('availability-filter-select');
const sortOrderSelect = document.getElementById('sort-order-select');
const bookGridElement = document.getElementById('catalog-book-grid');

let loadedBooks = [];
let wishlistBookIds = new Set();
let reservedBookIds = new Set(); // books this student already has a pending reservation for

searchInput.value = new URLSearchParams(window.location.search).get('search') || '';

/* ---------- Load the category list once ---------- */
async function loadCategoryOptions() {
  const { data } = await supabaseClient.from('books').select('category').eq('book_status', 'active');
  const categories = [...new Set((data || []).map((book) => book.category).filter(Boolean))].sort();
  categorySelect.insertAdjacentHTML('beforeend', categories.map((category) => `<option>${escapeHtml(category)}</option>`).join(''));
}

async function loadStudentState() {
  if (isStaffUser) return;
  wishlistBookIds = await fetchWishlistBookIds(userProfile.id);
  const { data } = await supabaseClient.from('reservations').select('book_id')
    .eq('user_id', userProfile.id).eq('reservation_status', 'pending');
  reservedBookIds = new Set((data || []).map((reservation) => reservation.book_id));
}

/* ---------- Search query (server side), availability filter (client side) ---------- */
/** Flowchart 2.2 Student — one search pass (each new filter/keyword starts the flow again) */
async function loadBooks() {
  bookGridElement.innerHTML = renderLoadingState('Retrieving item details…');
  // Input: Select filter and enter keywords
  const searchText = cleanSearchText(searchInput.value);

  // Step: Retrieve item details

  let booksQuery = supabaseClient.from('books').select(BOOK_FIELDS_WITH_COPIES).eq('book_status', 'active').limit(120);
  if (searchText) booksQuery = booksQuery.or(`title.ilike.%${searchText}%,authors.ilike.%${searchText}%,isbn.ilike.%${searchText.replace(/-/g, '')}%`);
  if (categorySelect.value) booksQuery = booksQuery.eq('category', categorySelect.value);
  if (sortOrderSelect.value === 'newest') booksQuery = booksQuery.order('created_at', { ascending: false });
  else if (sortOrderSelect.value === 'published') booksQuery = booksQuery.order('published_year', { ascending: false });
  else booksQuery = booksQuery.order('title');

  const { data, error } = await booksQuery;
  if (error) {
    bookGridElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Search failed', message: getErrorMessage(error) });
    refreshIcons();
    return;
  }

  loadedBooks = data.filter((book) => {
    const { availableCopies } = getAvailabilitySummary(book.book_items);
    if (availabilitySelect.value === 'available') return availableCopies > 0;
    if (availabilitySelect.value === 'on_loan') return availableCopies === 0;
    return true;
  });
  renderBookGrid();
}

function renderBookGrid() {
  document.getElementById('catalog-result-count').textContent = `${loadedBooks.length} book(s) found`;
  // Step: Decision - Any matching item found?
  if (!loadedBooks.length) {
    // No → Display "No results found" → Acquisition Request button → End
    bookGridElement.innerHTML = renderEmptyState({
      iconName: 'search-x', title: 'No results found',
      message: isStaffUser ? 'Try a different keyword.' : "Can't find it? Ask the library to buy it.",
      actionHtml: isStaffUser ? '' : `<a class="button button-primary button-small" href="catalog.html?tab=request&new=1&title=${encodeURIComponent(searchInput.value.trim())}">${icon('book-plus')} Acquisition Request</a>`,
    });
    refreshIcons();
    return;
  }

  // Yes → Display list of matching books with details (selecting one → Display item details, see openBookDetail)

  bookGridElement.innerHTML = loadedBooks.map((book) => `
    <article class="book-card">
      <div class="book-cover">
        ${renderBookCover(book)}
        ${isStaffUser ? '' : `
          <button type="button" class="wishlist-toggle" data-wishlist-book="${book.id}" aria-pressed="${wishlistBookIds.has(book.id)}"
                  aria-label="${wishlistBookIds.has(book.id) ? 'Remove from' : 'Save to'} wishlist: ${escapeHtml(book.title)}">${icon('heart')}</button>`}
      </div>
      <button type="button" class="book-card-button" data-open-book="${book.id}" aria-label="View details for ${escapeHtml(book.title)}">
        <div class="book-card-body">
          <h3 class="book-card-title">${escapeHtml(book.title)}</h3>
          <p class="book-card-author">${escapeHtml(book.authors || 'Unknown author')}</p>
          <p class="book-card-author">${icon('map-pin').replace('<i ', '<i style="width:12px;height:12px;vertical-align:-1px" ')} ${escapeHtml(book.shelf_location || 'Ask at counter')}</p>
          <div class="book-card-footer">${renderAvailabilityBadge(book.book_items)}</div>
        </div>
      </button>
    </article>`).join('');
  refreshIcons();
}

/* ---------- Wishlist toggle & open detail ---------- */
bookGridElement.addEventListener('click', async (event) => {
  const wishlistButton = event.target.closest('[data-wishlist-book]');
  const openBookButton = event.target.closest('[data-open-book]');
  if (wishlistButton) await toggleWishlist(wishlistButton.dataset.wishlistBook);
  if (openBookButton) openBookDetail(loadedBooks.find((book) => book.id === openBookButton.dataset.openBook));
});

async function toggleWishlist(bookId) {
  try {
    if (wishlistBookIds.has(bookId)) {
      await removeBookFromWishlist(userProfile.id, bookId);
      wishlistBookIds.delete(bookId);
      showToast('Removed from your wishlist.', 'information');
    } else {
      await addBookToWishlist(userProfile.id, bookId);
      wishlistBookIds.add(bookId);
      showToast('Saved to your wishlist.');
    }
    renderBookGrid();
  } catch (wishlistError) {
    showToast(getErrorMessage(wishlistError), 'error');
  }
}

/* ---------- Book detail modal ---------- */
function openBookDetail(book) {
  const availabilitySummary = getAvailabilitySummary(book.book_items);
  // Flowchart 3.1 Student: the Reserve button starts the flow; "Book Available?" is decided inside it
  const canReserve = !isStaffUser && !reservedBookIds.has(book.id);

  const copiesHtml = isStaffUser
    ? `<table class="data-table" style="margin-top:0.5rem"><thead><tr><th>Barcode</th><th>Status</th><th>Condition</th></tr></thead>
        <tbody>${book.book_items.map((bookItem) => `<tr><td>${escapeHtml(bookItem.item_barcode)}</td><td>${createStatusBadge(bookItem.item_status)}</td><td>${escapeHtml(bookItem.item_condition)}</td></tr>`).join('')}</tbody></table>`
    : `<p style="margin:0.25rem 0 0">${availabilitySummary.availableCopies} available · ${availabilitySummary.borrowedCopies} on loan · ${availabilitySummary.holdCopies} on hold</p>`;

  let studentActionsHtml = '';
  if (!isStaffUser) {
    if (reservedBookIds.has(book.id)) studentActionsHtml += `<span class="status-badge is-warning">Reserved for you — see My Reservations</span>`;
    else if (canReserve) studentActionsHtml += `<button class="button button-primary" id="reserve-book-button">${icon('bookmark-plus')} Reserve</button>`;
    else if (availabilitySummary.availableCopies) studentActionsHtml += `<span class="status-badge is-success">On the shelf — borrow it at the counter</span>`;
    studentActionsHtml += `
      <button class="button button-secondary" id="detail-wishlist-button">${icon('heart')} ${wishlistBookIds.has(book.id) ? 'Remove from wishlist' : 'Save to wishlist'}</button>
      <button class="button button-ghost" id="report-error-button">${icon('flag')} Report Error/ Feedback</button>`;
  }

  const { modalElement, closeModal } = openModal({
    title: book.title,
    isWide: true,
    bodyHtml: `
      <div class="book-detail">
        <div class="book-cover">${renderBookCover(book)}</div>
        <div>
          <p class="text-muted" style="margin-bottom:0.75rem">${escapeHtml(book.authors || 'Unknown author')}</p>
          <dl class="detail-list">
            <dt>Shelf</dt><dd><strong>${escapeHtml(book.shelf_location || 'Ask at counter')}</strong></dd>
            <dt>ISBN</dt><dd>${escapeHtml(book.isbn || '—')}</dd>
            <dt>Publisher</dt><dd>${escapeHtml(book.publisher || '—')}${book.published_year ? `, ${escapeHtml(book.published_year)}` : ''}</dd>
            <dt>Category</dt><dd>${escapeHtml(book.category || '—')}</dd>
            ${book.page_count ? `<dt>Pages</dt><dd>${book.page_count}</dd>` : ''}
            <dt>Availability</dt><dd>${renderAvailabilityBadge(book.book_items)}</dd>
          </dl>
          ${copiesHtml}
          ${book.description ? `<p style="margin-top:1rem;font-size:0.92rem">${escapeHtml(book.description)}</p>` : ''}
        </div>
      </div>`,
    footerHtml: isStaffUser
      ? `<a class="button button-primary" href="../staff/inventory.html?book=${book.id}">${icon('pencil')} Manage in inventory</a>`
      : studentActionsHtml,
  });

  // Flowchart 3.1 Student: the book is selected → run the reservation flow
  modalElement.querySelector('#reserve-book-button')?.addEventListener('click', async () => {
    closeModal();
    const libraryPolicies = await fetchLibraryPolicies();
    const newReservation = await reserveBookFlow(book, libraryPolicies.reservation_hold_days);
    if (newReservation) reservedBookIds.add(book.id);
    loadBooks(); // availability changed (a copy is now Reserved)
  });
  modalElement.querySelector('#detail-wishlist-button')?.addEventListener('click', async () => { closeModal(); await toggleWishlist(book.id); });
  modalElement.querySelector('#report-error-button')?.addEventListener('click', () => { closeModal(); openErrorReportModal(book); });
}

/* =====================================================================
   Flowchart 2.3 Student — Report Error/ Feedback
   Select "Report Error/ Feedback" → Display Item Error Report modal → [loop] Enter details and Submit
   → Decision: Feedback form complete?
       No  → Display describe error message → back to "Enter details and Submit"
       Yes → Update report → Display report update message → End
   ===================================================================== */
async function openErrorReportModal(book) {
  // Output: Display Item Error Report modal
  const { modalElement, closeModal } = openModal({
    title: 'Item Error Report',
    bodyHtml: `
      <p class="text-muted">About: <strong>${escapeHtml(book.title)}</strong> (${escapeHtml(book.shelf_location || 'no shelf')})</p>
      <form id="error-report-form" class="form-grid" novalidate>
        <div class="form-field"><label class="form-label" for="report-category-select">What's wrong?</label>
          <select class="form-select" id="report-category-select" name="report_category">
            <option value="">Choose a problem type</option>
            ${Object.entries(ERROR_REPORT_CATEGORIES).map(([categoryKey, categoryLabel]) => `<option value="${categoryKey}">${categoryLabel}</option>`).join('')}
          </select><span class="form-error" data-error-for="report_category" hidden></span></div>
        <div class="form-field"><label class="form-label" for="report-description-input">Describe the error</label>
          <textarea class="form-textarea" id="report-description-input" name="report_description" required placeholder="e.g. Pages 40–52 are torn"></textarea>
          <span class="form-error" data-error-for="report_description" hidden></span></div>
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="error-report-form" id="submit-report-button">Submit</button>`,
    onClose: () => reportFormWaiter.cancel(),
  });
  const reportForm = modalElement.querySelector('#error-report-form');
  const submitButton = modalElement.querySelector('#submit-report-button');
  const reportFormWaiter = createFormSubmissionWaiter(reportForm);

  while (true) {
    // Input: Enter details and Submit
    const reportDetails = await reportFormWaiter.nextSubmission();
    if (reportDetails === null) return; // closed → End

    // Step: Decision - Feedback form complete?
    const incompleteFields = {};
    if (!reportDetails.report_category) incompleteFields.report_category = 'Choose what is wrong.';
    if (reportDetails.report_description.length < 10) incompleteFields.report_description = 'Please describe the error (at least 10 characters).';
    showFieldValidationErrors(reportForm, incompleteFields);
    if (Object.keys(incompleteFields).length) continue; // No → Display describe error message → back to input

    // Yes → Update report
    setButtonLoading(submitButton, true, 'Submitting…');
    const { error } = await supabaseClient.from('item_error_reports').insert({
      user_id: userProfile.id, book_id: book.id, report_category: reportDetails.report_category, report_description: reportDetails.report_description,
    });
    setButtonLoading(submitButton, false);
    if (error) { showToast(getErrorMessage(error), 'error'); continue; }

    // Output: Display report update message → End
    closeModal();
    showToast('Report submitted. Library staff will look into it — track it under Report Issue.');
    return;
  }
}

/* ---------- Wire up filters ---------- */
document.getElementById('catalog-filter-form').addEventListener('submit', (event) => { event.preventDefault(); loadBooks(); });
searchInput.addEventListener('input', debounce(loadBooks, 350));
[categorySelect, availabilitySelect, sortOrderSelect].forEach((selectElement) => selectElement.addEventListener('change', loadBooks));

await Promise.all([loadCategoryOptions(), loadStudentState()]);
await loadBooks();

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'catalog', tableNames: ['books', 'book_items', 'wishlist_items', 'reservations'], onChange: async () => { await loadStudentState(); await loadBooks(); } });

// History tab (Module 2): your book requests, issue reports and saved-list changes
startHistoryTab({ loadHistoryItems: () => loadCatalogHistory({ userId: userProfile.id }), realtimeTables: ['acquisition_requests', 'item_error_reports', 'account_activity'] });

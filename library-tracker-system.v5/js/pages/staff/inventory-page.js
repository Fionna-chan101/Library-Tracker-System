/**
 * Module 2 (Staff) — Catalogue Dashboard. Implements these flowcharts:
 *   2.1 Staff  Add New Item              (Validate and check → Input valid? → Update new item and status → "item added")
 *   2.2 Staff  Search inventory          (Any matching inventory records found? → Global Inventory Report / "No inventory records match")
 *   2.3 Staff  Edit item metadata        (Retrieve item details → pre-filled form → [loop] All details valid? → Update Metadata)
 *   2.4 Staff  Archive / Delete Record   (active borrowings or reservations? → unable / confirm → Update item status)
 *   + Archived tab (archived books, "Unarchive / Restore") and report charts (inventory-report-charts.js)
 * Start of every chart: "Staff Select Catalogue Dashboard" = opening this page.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { BOOK_FIELDS_WITH_COPIES, cleanSearchText, getAvailabilitySummary, renderBookCover } from '../../core/catalog-helpers.js';
import { drawInventoryCharts } from './inventory-report-charts.js';
import { fetchBookMetadataByIsbn, isValidIsbn, normaliseIsbn } from '../../core/google-books-service.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, formatDate, getErrorMessage, getFormValues, icon, openModal,
  refreshIcons, renderEmptyState, renderLoadingState, setButtonLoading, showToast, setupTabs,
} from '../../core/user-interface-helpers.js';
import { showFieldValidationErrors } from '../../core/user-account-service.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadCatalogHistory } from '../../core/history-sources.js';

// Start → Staff Select Catalogue Dashboard
await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'inventory', pageTitle: 'Catalog' });

const inventoryTableContainer = document.getElementById('inventory-table-container');
const inventorySearchForm = document.getElementById('inventory-search-form');
const searchInput = document.getElementById('inventory-search-input');
const categorySelect = document.getElementById('inventory-category-select');
const archivedBooksContainer = document.getElementById('archived-books-container');
// The report also needs when each copy was added (for the line chart)
const INVENTORY_BOOK_FIELDS = BOOK_FIELDS_WITH_COPIES.replace('item_condition)', 'item_condition, acquired_date, created_at)');
const STAFF_EDITABLE_ITEM_STATUSES = ['available', 'damaged', 'lost', 'archived']; // borrowed / on_hold are set by the circulation functions
let loadedBooks = [];

async function loadCategoryOptions() {
  const { data } = await supabaseClient.from('books').select('category');
  const categories = [...new Set((data || []).map((book) => book.category).filter(Boolean))].sort();
  const selectedCategory = categorySelect.value;
  categorySelect.innerHTML = '<option value="">All categories</option>' + categories.map((category) => `<option>${escapeHtml(category)}</option>`).join('');
  categorySelect.value = selectedCategory;
  document.getElementById('category-suggestions')?.remove();
  document.body.insertAdjacentHTML('beforeend', `<datalist id="category-suggestions">${categories.map((category) => `<option value="${escapeHtml(category)}">`).join('')}</datalist>`);
}

/* =====================================================================
   Flowchart 2.2 Staff — Search
   Staff Select search bar → [loop] Select filter and enter keywords → Retrieve item details
   → Decision: Any matching inventory records found?
       Yes → Display Global Inventory Report → End
       No  → Display "No inventory records match" → back to "Select filter and enter keywords"
   ===================================================================== */
async function searchInventoryFlow() {
  inventoryTableContainer.innerHTML = renderLoadingState('Retrieving item details…');

  // Input: Select filter and enter keywords
  const keywords = cleanSearchText(searchInput.value);

  // Step: Retrieve item details (active titles; archived ones are in the Archived tab)
  let booksQuery = supabaseClient.from('books').select(INVENTORY_BOOK_FIELDS).eq('book_status', 'active').order('title').limit(500);
  if (keywords) booksQuery = booksQuery.or(`title.ilike.%${keywords}%,authors.ilike.%${keywords}%,isbn.ilike.%${keywords.replace(/-/g, '')}%`);
  if (categorySelect.value) booksQuery = booksQuery.eq('category', categorySelect.value);
  const { data, error } = await booksQuery;
  if (error) {
    inventoryTableContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) });
    return refreshIcons();
  }
  loadedBooks = data;

  // Step: Decision - Any matching inventory records found?
  if (!loadedBooks.length) {
    // No → Display "No inventory records match" → back to "Select filter and enter keywords"
    document.getElementById('inventory-report-summary').innerHTML = '';
    document.getElementById('inventory-charts-card').hidden = true;
    inventoryTableContainer.innerHTML = renderEmptyState({
      iconName: 'search-x', title: 'No inventory records match', message: 'Change the filter or keywords and search again.',
    });
    refreshIcons();
    searchInput.focus();
    return;
  }

  // Yes → Display Global Inventory Report → End
  displayGlobalInventoryReport(loadedBooks);
}

function displayGlobalInventoryReport(books) {
  const allCopies = books.flatMap((book) => book.book_items);
  const countCopies = (itemStatus) => allCopies.filter((bookItem) => bookItem.item_status === itemStatus).length;
  const reportFigures = [
    { iconName: 'library-big', value: books.length, label: 'Titles in this report' },
    { iconName: 'layers', value: allCopies.length, label: 'Physical copies' },
    { iconName: 'book-check', value: countCopies('available'), label: 'Available on shelf', iconVariant: 'is-success' },
    { iconName: 'book-open', value: `${countCopies('borrowed')} / ${countCopies('on_hold')}`, label: 'Borrowed / on hold', iconVariant: 'is-accent' },
    { iconName: 'book-x', value: `${countCopies('damaged')} / ${countCopies('lost')}`, label: 'Damaged / lost', iconVariant: 'is-danger' },
  ];
  document.getElementById('inventory-report-summary').innerHTML = `
    <div class="card" style="grid-column:1/-1;padding:0.85rem 1.25rem"><h3 style="margin:0">${icon('file-bar-chart')} Global Inventory Report</h3></div>
    ${reportFigures.map((reportFigure) => `
      <div class="card statistic-card"><span class="statistic-icon ${reportFigure.iconVariant || ''}">${icon(reportFigure.iconName)}</span>
        <span><span class="statistic-value">${escapeHtml(reportFigure.value)}</span><br><span class="statistic-label">${escapeHtml(reportFigure.label)}</span></span></div>`).join('')}`;

  inventoryTableContainer.innerHTML = `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Global Inventory Report</caption>
      <thead><tr><th scope="col">Title</th><th scope="col">ISBN</th><th scope="col">Category</th><th scope="col">Shelf</th><th scope="col">Copies</th><th scope="col">Status</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${books.map((book) => {
        const { availableCopies, totalCopies } = getAvailabilitySummary(book.book_items);
        return `
        <tr>
          <td data-label="Title"><span class="table-primary-text">${escapeHtml(book.title)}</span><br><small>${escapeHtml(book.authors || '')}</small></td>
          <td data-label="ISBN">${escapeHtml(book.isbn || '—')}</td>
          <td data-label="Category">${escapeHtml(book.category || '—')}</td>
          <td data-label="Shelf">${escapeHtml(book.shelf_location || '—')}</td>
          <td data-label="Copies"><span class="status-badge ${availableCopies ? 'is-success' : 'is-warning'}">${availableCopies}/${totalCopies} in</span></td>
          <td data-label="Status">${createStatusBadge(book.book_status)}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-manage-copies="${book.id}">${icon('layers')} Copies</button>
            <button class="button button-ghost button-small" data-edit-book="${book.id}">${icon('pencil')} Edit</button>
            <button class="button button-ghost button-small" data-archive-book="${book.id}">${icon('archive')} Archive/ Delete Record</button>
          </td>
        </tr>`;
      }).join('')}</tbody>
    </table>`;
  refreshIcons();
  drawInventoryCharts(books, reportFigures);
}

inventoryTableContainer.addEventListener('click', (event) => {
  const actionButton = event.target.closest('button');
  if (!actionButton) return;
  const findBook = (bookId) => loadedBooks.find((book) => book.id === bookId);
  if (actionButton.dataset.manageCopies) openCopiesModal(findBook(actionButton.dataset.manageCopies));
  if (actionButton.dataset.editBook) editItemMetadataFlow(actionButton.dataset.editBook);
  if (actionButton.dataset.archiveBook) archiveOrDeleteRecordFlow(findBook(actionButton.dataset.archiveBook));
});

/* =====================================================================
   Shared book form (2.1 Add New Item and 2.3 Edit Metadata) + "Validate and check"
   ===================================================================== */
function renderBookFormHtml(book, { isNewItem }) {
  const fieldValue = (fieldName) => escapeHtml(book[fieldName] ?? '');
  const errorSlot = (fieldName) => `<span class="form-error" data-error-for="${fieldName}" hidden></span>`;
  return `
    <div id="book-form-message" aria-live="assertive"></div>
    <form id="book-form" class="form-grid has-two-columns" novalidate>
      <div class="form-field spans-full">
        <label class="form-label" for="book-isbn-input">ISBN</label>
        <div class="input-with-button">
          <input class="form-input" id="book-isbn-input" name="isbn" value="${fieldValue('isbn')}" inputmode="numeric" placeholder="10 or 13 digits">
          <button type="button" class="button button-accent" id="fetch-isbn-button">${icon('sparkles')} Fetch from Google Books</button>
        </div>${errorSlot('isbn')}
      </div>
      <div class="form-field spans-full"><label class="form-label" for="book-title-input">Title <span class="required-marker">*</span></label>
        <input class="form-input" id="book-title-input" name="title" value="${fieldValue('title')}" required>${errorSlot('title')}</div>
      <div class="form-field spans-full"><label class="form-label" for="book-authors-input">Author(s)</label>
        <input class="form-input" id="book-authors-input" name="authors" value="${fieldValue('authors')}"></div>
      <div class="form-field"><label class="form-label" for="book-publisher-input">Publisher</label>
        <input class="form-input" id="book-publisher-input" name="publisher" value="${fieldValue('publisher')}"></div>
      <div class="form-field"><label class="form-label" for="book-year-input">Year published</label>
        <input class="form-input" id="book-year-input" name="published_year" value="${fieldValue('published_year')}" inputmode="numeric" maxlength="4">${errorSlot('published_year')}</div>
      <div class="form-field"><label class="form-label" for="book-category-input">Category</label>
        <input class="form-input" id="book-category-input" name="category" value="${fieldValue('category')}" list="category-suggestions"></div>
      <div class="form-field"><label class="form-label" for="book-pages-input">Pages</label>
        <input class="form-input" id="book-pages-input" name="page_count" value="${fieldValue('page_count')}" type="number" min="1">${errorSlot('page_count')}</div>
      <div class="form-field"><label class="form-label" for="book-shelf-input">Shelf location <span class="required-marker">*</span></label>
        <input class="form-input" id="book-shelf-input" name="shelf_location" value="${fieldValue('shelf_location')}" placeholder="Level 1 · Shelf A3" required>${errorSlot('shelf_location')}</div>
      ${isNewItem ? `<div class="form-field"><label class="form-label" for="book-copies-input">Number of copies</label>
        <input class="form-input" id="book-copies-input" name="number_of_copies" type="number" min="0" max="50" value="1">${errorSlot('number_of_copies')}</div>` : '<div></div>'}
      <div class="form-field spans-full"><label class="form-label" for="book-cover-input">Cover image URL</label>
        <div class="cluster" style="flex-wrap:nowrap;align-items:flex-start">
          <input class="form-input" id="book-cover-input" name="cover_image_url" value="${fieldValue('cover_image_url')}">
          <div class="book-cover" id="book-cover-preview" style="width:52px;flex-shrink:0;border-radius:6px">${renderBookCover(book.title ? book : { title: '' })}</div>
        </div>${errorSlot('cover_image_url')}</div>
      <div class="form-field spans-full"><label class="form-label" for="book-description-input">Description</label>
        <textarea class="form-textarea" id="book-description-input" name="description">${fieldValue('description')}</textarea></div>
    </form>`;
}

/** Google Books lookup fills the form from the ISBN */
function attachGoogleBooksLookup(modalElement) {
  const bookForm = modalElement.querySelector('#book-form');
  const coverInput = modalElement.querySelector('#book-cover-input');
  coverInput.addEventListener('change', () => {
    modalElement.querySelector('#book-cover-preview').innerHTML = renderBookCover({ title: 'Cover', cover_image_url: coverInput.value });
  });
  const fetchMetadataIntoForm = async () => {
    const fetchButton = modalElement.querySelector('#fetch-isbn-button');
    setButtonLoading(fetchButton, true, 'Fetching…');
    try {
      const bookMetadata = await fetchBookMetadataByIsbn(bookForm.elements.isbn.value);
      if (!bookMetadata) throw new Error('Google Books has no record for this ISBN. Please enter the details by hand.');
      ['isbn', 'title', 'authors', 'publisher', 'published_year', 'category', 'page_count', 'cover_image_url', 'description']
        .forEach((fieldName) => { if (bookMetadata[fieldName]) bookForm.elements[fieldName].value = bookMetadata[fieldName]; });
      coverInput.dispatchEvent(new Event('change'));
      showToast('Book details fetched from Google Books.');
    } catch (fetchError) {
      showToast(getErrorMessage(fetchError), 'error');
    } finally {
      setButtonLoading(fetchButton, false);
    }
  };
  modalElement.querySelector('#fetch-isbn-button').addEventListener('click', fetchMetadataIntoForm);
  return fetchMetadataIntoForm;
}

/** Step: Validate and check — returns { validationErrors, bookRecord } */
async function validateAndCheckBookMetadata(formValues, { existingBookId = null, isNewItem }) {
  const validationErrors = {};
  const currentYear = new Date().getFullYear();
  if (!formValues.title || formValues.title.length < 2) validationErrors.title = 'Enter the title.';
  if (!formValues.shelf_location) validationErrors.shelf_location = 'Enter the shelf location, e.g. Level 1 · Shelf A3.';
  if (formValues.isbn && !isValidIsbn(formValues.isbn)) validationErrors.isbn = 'ISBN must have 10 or 13 digits.';
  if (formValues.published_year && !(/^\d{4}$/.test(formValues.published_year) && Number(formValues.published_year) <= currentYear + 1)) {
    validationErrors.published_year = `Enter a 4-digit year up to ${currentYear + 1}.`;
  }
  if (formValues.page_count && !(Number.isInteger(Number(formValues.page_count)) && Number(formValues.page_count) > 0)) validationErrors.page_count = 'Pages must be a whole number above 0.';
  if (formValues.cover_image_url && !/^https?:\/\//i.test(formValues.cover_image_url)) validationErrors.cover_image_url = 'The cover URL must start with http:// or https://';
  if (isNewItem && !(Number(formValues.number_of_copies) >= 0 && Number(formValues.number_of_copies) <= 50)) validationErrors.number_of_copies = 'Copies must be between 0 and 50.';

  // Check: the ISBN must not belong to another book
  if (formValues.isbn && !validationErrors.isbn) {
    let duplicateQuery = supabaseClient.from('books').select('id, title').eq('isbn', normaliseIsbn(formValues.isbn));
    if (existingBookId) duplicateQuery = duplicateQuery.neq('id', existingBookId);
    const { data: duplicateBooks } = await duplicateQuery;
    if (duplicateBooks?.length) validationErrors.isbn = `This ISBN already belongs to "${duplicateBooks[0].title}".`;
  }

  const bookRecord = {
    isbn: formValues.isbn ? normaliseIsbn(formValues.isbn) : null,
    title: formValues.title,
    authors: formValues.authors || null,
    publisher: formValues.publisher || null,
    published_year: formValues.published_year || null,
    category: formValues.category || null,
    page_count: formValues.page_count ? Number(formValues.page_count) : null,
    shelf_location: formValues.shelf_location,
    cover_image_url: formValues.cover_image_url || null,
    description: formValues.description || null,
  };
  return { validationErrors, bookRecord };
}

/* =====================================================================
   Flowchart 2.1 Staff — Add New Item
   Select "Add New Item" → Displays New Catalog Entry Form → Enter book metadata → Validate and check
   → Decision: Input valid?
       Yes → Update new item and status → Display item added message → End
       No  → Display Validation Error → End   (this attempt ends; the form stays open so staff can start again)
   ===================================================================== */
async function addNewItemFlow(prefilledIsbn = '') {
  // Output: Displays New Catalog Entry Form
  const { modalElement, closeModal } = openModal({
    title: 'New Catalog Entry',
    isWide: true,
    bodyHtml: renderBookFormHtml({ isbn: prefilledIsbn }, { isNewItem: true }),
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" id="save-new-item-button">Add item</button>`,
  });
  const fetchMetadataIntoForm = attachGoogleBooksLookup(modalElement);
  if (prefilledIsbn) fetchMetadataIntoForm();
  const bookForm = modalElement.querySelector('#book-form');
  const messageElement = modalElement.querySelector('#book-form-message');

  modalElement.querySelector('#save-new-item-button').addEventListener('click', async (event) => {
    const saveButton = event.currentTarget;
    // Input: Enter book metadata
    const formValues = getFormValues(bookForm);

    // Step: Validate and check
    setButtonLoading(saveButton, true, 'Checking…');
    const { validationErrors, bookRecord } = await validateAndCheckBookMetadata(formValues, { isNewItem: true });
    showFieldValidationErrors(bookForm, validationErrors);

    // Step: Decision - Input valid?
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → End
      setButtonLoading(saveButton, false);
      messageElement.innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Validation error: please fix the highlighted fields, then click "Add item" again.</p></div>`;
      refreshIcons();
      return;
    }

    // Yes → Update new item and status (title is "active"; each new copy is "available")
    setButtonLoading(saveButton, true, 'Adding…');
    try {
      const { data: newBook, error } = await supabaseClient.from('books').insert({ ...bookRecord, book_status: 'active' }).select('id').single();
      if (error) throw error;
      await createBookCopies(newBook.id, Number(formValues.number_of_copies || 0));
      // Output: Display item added message → End
      closeModal();
      showToast(`Item added: "${bookRecord.title}" with ${Number(formValues.number_of_copies || 0)} copy(ies).`);
      await loadCategoryOptions();
      searchInventoryFlow();
    } catch (saveError) {
      setButtonLoading(saveButton, false);
      showToast(getErrorMessage(saveError), 'error');
    }
  });
}
document.getElementById('add-new-item-button').addEventListener('click', () => addNewItemFlow());

/* =====================================================================
   Flowchart 2.3 Staff — Edit item metadata
   Select specific item, click "Edit" → Retrieve item details → [loop] Display pre-filled Edit Metadata Form
   → Modifies fields and click "Update" → Decision: All details valid?
       No  → Display Validation Error → back to the pre-filled form
       Yes → Update Metadata → Display Metadata update message → End
   ===================================================================== */
async function editItemMetadataFlow(bookId) {
  // Step: Retrieve item details
  const { data: book, error } = await supabaseClient.from('books').select(BOOK_FIELDS_WITH_COPIES).eq('id', bookId).single();
  if (error) return showToast(getErrorMessage(error), 'error');

  // Output: Display pre-filled Edit Metadata Form
  const { modalElement, closeModal } = openModal({
    title: `Edit Metadata — ${book.title}`,
    isWide: true,
    bodyHtml: renderBookFormHtml(book, { isNewItem: false }),
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="book-form" id="update-metadata-button">Update</button>`,
    onClose: () => editFormWaiter.cancel(),
  });
  attachGoogleBooksLookup(modalElement);
  const bookForm = modalElement.querySelector('#book-form');
  const messageElement = modalElement.querySelector('#book-form-message');
  const updateButton = modalElement.querySelector('#update-metadata-button');
  const editFormWaiter = createFormSubmissionWaiter(bookForm);

  // Backward arrow "Display Validation Error → Display pre-filled Edit Metadata Form" → this while loop
  while (true) {
    // Input: Modifies fields and click "Update"
    const formValues = await editFormWaiter.nextSubmission();
    if (formValues === null) return; // closed → End

    // Step: Decision - All details valid?
    setButtonLoading(updateButton, true, 'Checking…');
    const { validationErrors, bookRecord } = await validateAndCheckBookMetadata(formValues, { existingBookId: book.id, isNewItem: false });
    showFieldValidationErrors(bookForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to the pre-filled form
      setButtonLoading(updateButton, false);
      messageElement.innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Validation error: please fix the highlighted fields.</p></div>`;
      refreshIcons();
      continue;
    }

    // Yes → Update Metadata
    setButtonLoading(updateButton, true, 'Updating…');
    const { error: updateError } = await supabaseClient.from('books').update(bookRecord).eq('id', book.id);
    setButtonLoading(updateButton, false);
    if (updateError) { showToast(getErrorMessage(updateError), 'error'); continue; }

    // Output: Display Metadata update message → End
    closeModal();
    showToast(`Metadata updated for "${bookRecord.title}".`);
    await loadCategoryOptions();
    searchInventoryFlow();
    return;
  }
}

/* ---------------- Copies (book_items) ---------------- */

/** Next barcode number, e.g. LIB-0042 → 43 */
async function getNextBarcodeNumber() {
  const { data } = await supabaseClient.from('book_items').select('item_barcode').like('item_barcode', 'LIB-%')
    .order('item_barcode', { ascending: false }).limit(1);
  return data?.length ? Number(data[0].item_barcode.replace('LIB-', '')) + 1 : 1;
}

async function createBookCopies(bookId, numberOfCopies) {
  if (numberOfCopies < 1) return;
  const firstBarcodeNumber = await getNextBarcodeNumber();
  const newCopies = Array.from({ length: numberOfCopies }, (_, copyIndex) => ({
    book_id: bookId, item_barcode: `LIB-${String(firstBarcodeNumber + copyIndex).padStart(4, '0')}`, item_condition: 'new',
  }));
  const { error } = await supabaseClient.from('book_items').insert(newCopies);
  if (error) throw error;
}

async function openCopiesModal(book) {
  const { modalElement } = openModal({ title: `Copies of "${book.title}"`, isWide: true, bodyHtml: renderLoadingState() });
  const modalBody = modalElement.querySelector('.modal-body');

  async function renderCopies() {
    const { data: bookItems } = await supabaseClient.from('book_items').select('*').eq('book_id', book.id).order('item_barcode');
    modalBody.innerHTML = `
      <div class="cluster-between" style="margin-bottom:0.75rem">
        <p class="text-muted" style="margin:0">Shelf: <strong>${escapeHtml(book.shelf_location || '—')}</strong></p>
        <button class="button button-primary button-small" id="add-copy-button">${icon('plus')} Add copy</button>
      </div>
      ${bookItems.length ? `
      <table class="data-table is-responsive">
        <thead><tr><th>Barcode</th><th>Status</th><th>Condition</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
        <tbody>${bookItems.map((bookItem) => {
          const isSystemManaged = ['borrowed', 'on_hold'].includes(bookItem.item_status);
          return `
          <tr data-item-id="${bookItem.id}">
            <td data-label="Barcode" class="table-primary-text">${escapeHtml(bookItem.item_barcode)}</td>
            <td data-label="Status">
              ${isSystemManaged ? `${createStatusBadge(bookItem.item_status)}<br><small>Managed by circulation desk</small>` : `
              <label class="visually-hidden" for="status-${bookItem.id}">Status of ${escapeHtml(bookItem.item_barcode)}</label>
              <select class="form-select" id="status-${bookItem.id}" data-item-field="item_status" style="min-height:36px">
                ${STAFF_EDITABLE_ITEM_STATUSES.map((itemStatus) => `<option value="${itemStatus}" ${itemStatus === bookItem.item_status ? 'selected' : ''}>${itemStatus}</option>`).join('')}
              </select>`}
            </td>
            <td data-label="Condition">
              <label class="visually-hidden" for="condition-${bookItem.id}">Condition of ${escapeHtml(bookItem.item_barcode)}</label>
              <select class="form-select" id="condition-${bookItem.id}" data-item-field="item_condition" style="min-height:36px">
                ${['new', 'good', 'fair', 'poor'].map((itemCondition) => `<option ${itemCondition === bookItem.item_condition ? 'selected' : ''}>${itemCondition}</option>`).join('')}
              </select>
            </td>
            <td class="table-actions">${isSystemManaged ? '' : `<button class="button button-ghost button-small" data-delete-copy="${bookItem.id}" aria-label="Delete copy ${escapeHtml(bookItem.item_barcode)}">${icon('trash-2')}</button>`}</td>
          </tr>`;
        }).join('')}</tbody>
      </table>` : renderEmptyState({ iconName: 'layers', title: 'No copies yet' })}`;
    refreshIcons();
  }
  await renderCopies();

  // Inline edits save immediately
  modalBody.addEventListener('change', async (event) => {
    const fieldName = event.target.dataset.itemField;
    if (!fieldName) return;
    const itemId = event.target.closest('tr').dataset.itemId;
    const { error } = await supabaseClient.from('book_items').update({ [fieldName]: event.target.value }).eq('id', itemId);
    if (error) return showToast(getErrorMessage(error), 'error');
    showToast('Copy updated.');
    searchInventoryFlow();
  });

  modalBody.addEventListener('click', async (event) => {
    if (event.target.closest('#add-copy-button')) {
      try { await createBookCopies(book.id, 1); showToast('Copy added.'); await renderCopies(); searchInventoryFlow(); }
      catch (addError) { showToast(getErrorMessage(addError), 'error'); }
    }
    const deleteButton = event.target.closest('[data-delete-copy]');
    if (deleteButton) {
      if (!(await confirmAction({ title: 'Delete this copy?', message: 'Copies with borrowing history cannot be deleted — set them to "archived" instead.', confirmLabel: 'Delete', isDanger: true }))) return;
      const { error } = await supabaseClient.from('book_items').delete().eq('id', deleteButton.dataset.deleteCopy);
      if (error) return showToast(/foreign key/i.test(error.message) ? 'This copy has borrowing history. Set its status to "archived" instead.' : getErrorMessage(error), 'error');
      showToast('Copy deleted.', 'information');
      await renderCopies();
      searchInventoryFlow();
    }
  });
}


/* =====================================================================
   Flowchart 2.4 Staff — Archive / Delete Record
   Click "Archive/ Delete Record" → Decision: Item have active borrowings or reservations?
       Yes → Display unable to archive message → End
       No  → Display delete confirmation → Click "Confirm" → Update item status → Display item archived message → End
   ===================================================================== */
async function archiveOrDeleteRecordFlow(book) {
  // Step: Decision - Item have active borrowings or reservations?
  const { data: activityCheck, error } = await supabaseClient.rpc('check_active_borrowings_or_reservations', { p_book_id: book.id });
  if (error) return showToast(getErrorMessage(error), 'error');

  if (activityCheck.has_active_borrowings_or_reservations) {
    // Yes → Display unable to archive message → End
    return showToast(`Unable to archive "${book.title}": it has ${activityCheck.active_borrowing_count} active borrowing(s) and ${activityCheck.active_reservation_count} active reservation(s).`, 'error');
  }

  // No → Display delete confirmation → Click "Confirm"
  const isConfirmed = await confirmAction({
    title: 'Archive / delete this record?',
    message: `"${book.title}" will be hidden from the catalog and its copies archived. Nothing is deleted: it moves to the Archived tab, where you can restore it.`,
    confirmLabel: 'Confirm', isDanger: true,
  });
  if (!isConfirmed) return; // not confirmed → End without changes

  // Step: Update item status (the database re-checks for active borrowings/reservations first)
  const { error: archiveError } = await supabaseClient.rpc('archive_book_record', { p_book_id: book.id });
  if (archiveError) return showToast(getErrorMessage(archiveError), 'error');

  // Output: Display item archived message → End
  showToast(`Item archived: "${book.title}". It is now in the Archived tab.`);
  searchInventoryFlow();
  loadArchivedBooks();
}

/* =====================================================================
   Archived tab — archived books, with "Unarchive / Restore"
   ===================================================================== */
let archivedBooks = [];

async function loadArchivedBooks() {
  const { data, error } = await supabaseClient.from('books').select(BOOK_FIELDS_WITH_COPIES + ', updated_at')
    .eq('book_status', 'archived').order('updated_at', { ascending: false });
  if (error) {
    archivedBooksContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load archived books', message: getErrorMessage(error) });
    return refreshIcons();
  }
  archivedBooks = data;
  document.getElementById('archived-count').textContent = archivedBooks.length;
  archivedBooksContainer.innerHTML = archivedBooks.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Archived books</caption>
      <thead><tr><th scope="col">Title</th><th scope="col">ISBN</th><th scope="col">Category</th><th scope="col">Archived on</th><th scope="col">Copies</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${archivedBooks.map((book) => `
        <tr>
          <td data-label="Title"><span class="table-primary-text">${escapeHtml(book.title)}</span><br><small>${escapeHtml(book.authors || '')}</small></td>
          <td data-label="ISBN">${escapeHtml(book.isbn || '—')}</td>
          <td data-label="Category">${escapeHtml(book.category || '—')}</td>
          <td data-label="Archived on">${formatDate(book.updated_at)}</td>
          <td data-label="Copies">${book.book_items.length}</td>
          <td class="table-actions"><button class="button button-secondary button-small" data-restore-book="${book.id}">${icon('archive-restore')} Unarchive / Restore</button></td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'archive', title: 'No archived books', message: 'Books you archive from the inventory appear here.' });
  refreshIcons();
}

/** Unarchive / Restore: the book returns to the catalog and its archived copies go back on the shelf */
async function restoreArchivedBook(book) {
  const isConfirmed = await confirmAction({
    title: 'Unarchive / restore this book?',
    message: `"${book.title}" will appear in the catalog again, and its archived copies become available.`,
    confirmLabel: 'Restore',
  });
  if (!isConfirmed) return;
  const { data: restoreResult, error } = await supabaseClient.rpc('restore_book_record', { p_book_id: book.id });
  if (error) return showToast(getErrorMessage(error), 'error');
  showToast(`"${book.title}" is back in the catalog (${restoreResult.restored_copy_count} copies available).`);
  loadArchivedBooks();
  searchInventoryFlow();
}

archivedBooksContainer.addEventListener('click', (event) => {
  const restoreButton = event.target.closest('[data-restore-book]');
  if (restoreButton) restoreArchivedBook(archivedBooks.find((book) => book.id === restoreButton.dataset.restoreBook));
});

/* =====================================================================
   Start
   ===================================================================== */
inventorySearchForm.addEventListener('submit', (event) => { event.preventDefault(); searchInventoryFlow(); });
categorySelect.addEventListener('change', searchInventoryFlow);

await loadCategoryOptions();
await searchInventoryFlow();
loadArchivedBooks();

// Deep links: ?add=1, ?isbn=978… (from an approved purchase request), ?book=<id>
const urlParameters = new URLSearchParams(window.location.search);
if (urlParameters.get('add')) addNewItemFlow();
if (urlParameters.get('isbn')) addNewItemFlow(urlParameters.get('isbn'));
if (urlParameters.get('book')) editItemMetadataFlow(urlParameters.get('book'));

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'inventory', tableNames: ['books', 'book_items'], onChange: () => { searchInventoryFlow(); loadArchivedBooks(); } });

// History tab (Module 2): every book request and issue report, and archived books
setupTabs(document.getElementById('module-tabs'));
startHistoryTab({ loadHistoryItems: () => loadCatalogHistory({ isStaff: true }), realtimeTables: ['acquisition_requests', 'item_error_reports', 'books'], showPerson: true });

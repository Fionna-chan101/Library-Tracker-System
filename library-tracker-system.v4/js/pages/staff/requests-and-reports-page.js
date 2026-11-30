/**
 * M2 (staff) — Respond to acquisition requests and item error reports.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { ERROR_REPORT_CATEGORIES } from '../../core/catalog-helpers.js';
import {
  confirmAction, createStatusBadge, escapeHtml, formatDate, getErrorMessage, icon, openModal, refreshIcons,
  renderEmptyState, renderLoadingState, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';

await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'requests-and-reports', pageTitle: 'Requests & Reports' });
setupTabs(document.getElementById('staff-requests-tabs'));

const requestsContainer = document.getElementById('staff-requests-container');
const reportsContainer = document.getElementById('staff-reports-container');
let loadedRequests = [];
let loadedReports = [];

async function updateTabCounts() {
  const [{ count: pendingCount }, { count: openCount }] = await Promise.all([
    supabaseClient.from('acquisition_requests').select('id', { count: 'exact', head: true }).eq('request_status', 'pending'),
    supabaseClient.from('item_error_reports').select('id', { count: 'exact', head: true }).eq('report_status', 'open'),
  ]);
  document.getElementById('pending-requests-count').textContent = pendingCount ?? 0;
  document.getElementById('open-reports-count').textContent = openCount ?? 0;
}

/* ---------------- Acquisition requests ---------------- */
async function loadRequests() {
  requestsContainer.innerHTML = renderLoadingState();
  let requestsQuery = supabaseClient.from('acquisition_requests').select('*, profiles(full_name, library_identifier)').order('created_at', { ascending: false });
  const statusFilter = document.getElementById('request-status-filter').value;
  if (statusFilter) requestsQuery = requestsQuery.eq('request_status', statusFilter);
  const { data, error } = await requestsQuery;
  if (error) { requestsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); return refreshIcons(); }
  loadedRequests = data;

  requestsContainer.innerHTML = data.length ? `
    <table class="data-table is-responsive">
      <thead><tr><th>Book</th><th>Requested by</th><th>Reason</th><th>Date</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${data.map((acquisitionRequest) => `
        <tr>
          <td data-label="Book"><span class="table-primary-text">${escapeHtml(acquisitionRequest.title)}</span><br><small>${escapeHtml(acquisitionRequest.authors || '')} ${acquisitionRequest.isbn ? `· ${escapeHtml(acquisitionRequest.isbn)}` : ''}</small></td>
          <td data-label="Requested by">${escapeHtml(acquisitionRequest.profiles.full_name)}<br><small>${escapeHtml(acquisitionRequest.profiles.library_identifier)}</small></td>
          <td data-label="Reason">${escapeHtml(acquisitionRequest.request_reason || '—')}</td>
          <td data-label="Date">${formatDate(acquisitionRequest.created_at)}</td>
          <td data-label="Status">${createStatusBadge(acquisitionRequest.request_status)}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-respond-request="${acquisitionRequest.id}">${icon('message-square-reply')} Respond</button>
            ${acquisitionRequest.isbn && acquisitionRequest.request_status !== 'rejected' ? `<a class="button button-ghost button-small" href="inventory.html?isbn=${encodeURIComponent(acquisitionRequest.isbn)}">${icon('book-plus')} Add to catalog</a>` : ''}
            <button class="button button-ghost button-small" data-delete-request="${acquisitionRequest.id}" aria-label="Delete request">${icon('trash-2')}</button>
          </td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'inbox', title: 'No requests in this view' });
  refreshIcons();
}

/* ---------------- Error reports ---------------- */
async function loadReports() {
  reportsContainer.innerHTML = renderLoadingState();
  let reportsQuery = supabaseClient.from('item_error_reports').select('*, books(id, title, shelf_location), profiles(full_name, library_identifier)').order('created_at', { ascending: false });
  const statusFilter = document.getElementById('report-status-filter').value;
  if (statusFilter) reportsQuery = reportsQuery.eq('report_status', statusFilter);
  const { data, error } = await reportsQuery;
  if (error) { reportsContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); return refreshIcons(); }
  loadedReports = data;

  reportsContainer.innerHTML = data.length ? `
    <table class="data-table is-responsive">
      <thead><tr><th>Book</th><th>Problem</th><th>Reported by</th><th>Date</th><th>Status</th><th><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${data.map((errorReport) => `
        <tr>
          <td data-label="Book"><span class="table-primary-text">${escapeHtml(errorReport.books?.title || '—')}</span><br><small>${escapeHtml(errorReport.books?.shelf_location || '')}</small></td>
          <td data-label="Problem"><strong>${escapeHtml(ERROR_REPORT_CATEGORIES[errorReport.report_category])}</strong><br><small>${escapeHtml(errorReport.report_description)}</small></td>
          <td data-label="Reported by">${escapeHtml(errorReport.profiles.full_name)}</td>
          <td data-label="Date">${formatDate(errorReport.created_at)}</td>
          <td data-label="Status">${createStatusBadge(errorReport.report_status)}</td>
          <td class="table-actions">
            <button class="button button-secondary button-small" data-respond-report="${errorReport.id}">${icon('message-square-reply')} Respond</button>
            ${errorReport.books ? `<a class="button button-ghost button-small" href="inventory.html?book=${errorReport.books.id}">${icon('pencil')} Edit book</a>` : ''}
          </td>
        </tr>`).join('')}</tbody>
    </table>` : renderEmptyState({ iconName: 'flag', title: 'No reports in this view' });
  refreshIcons();
}

/* ---------------- Shared "respond" modal (status + message to the student) ---------------- */
function openRespondModal({ title, tableName, record, statusFieldName, statusOptions, onSaved }) {
  const { modalElement, closeModal } = openModal({
    title,
    bodyHtml: `
      <form class="form-grid" id="respond-form">
        <div class="form-field"><label class="form-label" for="respond-status-select">Status</label>
          <select class="form-select" id="respond-status-select">
            ${statusOptions.map((statusOption) => `<option value="${statusOption}" ${statusOption === record[statusFieldName] ? 'selected' : ''}>${statusOption[0].toUpperCase() + statusOption.slice(1)}</option>`).join('')}
          </select></div>
        <div class="form-field"><label class="form-label" for="respond-message-input">Message to the student</label>
          <textarea class="form-textarea" id="respond-message-input">${escapeHtml(record.staff_response || '')}</textarea></div>
      </form>`,
    footerHtml: '<button class="button button-secondary" data-close-modal>Cancel</button><button class="button button-primary" id="save-response-button">Save</button>',
  });
  modalElement.querySelector('#save-response-button').addEventListener('click', async (event) => {
    setButtonLoading(event.currentTarget, true, 'Saving…');
    const { error } = await supabaseClient.from(tableName).update({
      [statusFieldName]: modalElement.querySelector('#respond-status-select').value,
      staff_response: modalElement.querySelector('#respond-message-input').value.trim() || null,
    }).eq('id', record.id);
    if (error) { setButtonLoading(event.currentTarget, false); return showToast(getErrorMessage(error), 'error'); }
    closeModal();
    showToast('Response saved.');
    onSaved();
    updateTabCounts();
  });
}

requestsContainer.addEventListener('click', async (event) => {
  const respondButton = event.target.closest('[data-respond-request]');
  const deleteButton = event.target.closest('[data-delete-request]');
  if (respondButton) {
    const acquisitionRequest = loadedRequests.find((request) => request.id === respondButton.dataset.respondRequest);
    openRespondModal({ title: `Request: ${acquisitionRequest.title}`, tableName: 'acquisition_requests', record: acquisitionRequest,
      statusFieldName: 'request_status', statusOptions: ['pending', 'approved', 'purchased', 'rejected'], onSaved: loadRequests });
  }
  if (deleteButton && await confirmAction({ title: 'Delete request?', message: 'This cannot be undone.', confirmLabel: 'Delete', isDanger: true })) {
    const { error } = await supabaseClient.from('acquisition_requests').delete().eq('id', deleteButton.dataset.deleteRequest);
    if (error) return showToast(getErrorMessage(error), 'error');
    loadRequests(); updateTabCounts();
  }
});

reportsContainer.addEventListener('click', (event) => {
  const respondButton = event.target.closest('[data-respond-report]');
  if (!respondButton) return;
  const errorReport = loadedReports.find((report) => report.id === respondButton.dataset.respondReport);
  openRespondModal({ title: 'Error report', tableName: 'item_error_reports', record: errorReport,
    statusFieldName: 'report_status', statusOptions: ['open', 'resolved', 'dismissed'], onSaved: loadReports });
});

document.getElementById('request-status-filter').addEventListener('change', loadRequests);
document.getElementById('report-status-filter').addEventListener('change', loadReports);
updateTabCounts();
loadRequests();
loadReports();

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'staff-requests', tableNames: ['acquisition_requests', 'item_error_reports'], onChange: () => Promise.all([loadRequests(), loadReports(), updateTabCounts()]) });

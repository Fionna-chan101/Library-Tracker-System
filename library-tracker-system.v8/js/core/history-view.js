/**
 * History tab — one small helper used by all 6 modules (students and staff).
 *
 * A page gives it:
 *   containerElement  where to draw the history
 *   loadHistoryItems  async function that reads Supabase and returns a list of items:
 *                     { date, activity, details, status, person }   (status and person are optional)
 *   realtimeTables    tables to watch: when one changes, the history is read again from Supabase
 *   showPerson        true on staff pages, so the "Student / user" column is shown
 *
 * The history loads the first time its tab is opened (start()), newest first, with a search box.
 * On phones the table turns into cards (the "is-responsive" table style).
 */
import { subscribeToTableChanges } from './realtime-sync.js';
import {
  createStatusBadge, escapeHtml, formatDateTime, getErrorMessage, refreshIcons, renderEmptyState, renderLoadingState,
} from './user-interface-helpers.js';

export function createHistoryView({ containerElement, loadHistoryItems, realtimeTables, showPerson = false, emptyMessage = '' }) {
  let historyItems = [];
  let hasStarted = false;

  containerElement.innerHTML = `
    <div class="cluster" style="justify-content:space-between;margin-bottom:0.75rem">
      <input type="search" class="form-input" style="max-width:22rem" placeholder="Search history" aria-label="Search history" data-history-search>
      <small class="text-muted" data-history-count aria-live="polite"></small>
    </div>
    <div class="table-wrapper" data-history-list></div>`;
  const searchInput = containerElement.querySelector('[data-history-search]');
  const listElement = containerElement.querySelector('[data-history-list]');
  const countElement = containerElement.querySelector('[data-history-count]');

  function drawHistory() {
    const searchText = searchInput.value.trim().toLowerCase();
    const shownItems = historyItems.filter((item) => !searchText
      || [item.activity, item.details, item.person, item.status].join(' ').toLowerCase().includes(searchText));
    countElement.textContent = `${shownItems.length} of ${historyItems.length} records`;

    if (!shownItems.length) {
      listElement.innerHTML = renderEmptyState({
        iconName: 'history',
        title: historyItems.length ? 'Nothing matches your search' : 'No history yet',
        message: historyItems.length ? 'Try another word.' : emptyMessage,
      });
      return refreshIcons();
    }
    listElement.innerHTML = `
      <table class="data-table is-responsive">
        <caption class="visually-hidden">History</caption>
        <thead><tr>
          <th scope="col">Date</th>${showPerson ? '<th scope="col">User</th>' : ''}<th scope="col">Activity</th><th scope="col">Details</th><th scope="col">Status</th>
        </tr></thead>
        <tbody>${shownItems.map((item) => `
          <tr>
            <td data-label="Date">${escapeHtml(formatDateTime(item.date))}</td>
            ${showPerson ? `<td data-label="User">${escapeHtml(item.person || '—')}</td>` : ''}
            <td data-label="Activity"><span class="table-primary-text">${escapeHtml(item.activity)}</span></td>
            <td data-label="Details">${escapeHtml(item.details || '—')}</td>
            <td data-label="Status">${item.status ? createStatusBadge(item.status) : '—'}</td>
          </tr>`).join('')}
        </tbody>
      </table>`;
  }

  async function reloadHistory() {
    if (!historyItems.length) listElement.innerHTML = renderLoadingState('Loading history…');
    try {
      const loadedItems = await loadHistoryItems();
      historyItems = loadedItems.filter((item) => item.date).sort((first, second) => new Date(second.date) - new Date(first.date));
      drawHistory();
    } catch (loadError) {
      listElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load the history', message: getErrorMessage(loadError) });
      refreshIcons();
    }
  }

  searchInput.addEventListener('input', drawHistory);

  return {
    /** Call when the History tab is opened. The first call also starts the real-time updates. */
    start() {
      if (!hasStarted) {
        hasStarted = true;
        subscribeToTableChanges({ channelName: 'history', tableNames: realtimeTables, onChange: reloadHistory });
      }
      return reloadHistory();
    },
  };
}

/**
 * Connect the page's History tab (#module-history-tab) to its panel (#module-history-container).
 * The history is read from Supabase the first time the tab is selected, then kept up to date in real time.
 */
export function startHistoryTab(historyOptions) {
  const historyTabButton = document.getElementById('module-history-tab');
  const historyView = createHistoryView({ containerElement: document.getElementById('module-history-container'), ...historyOptions });
  const startWhenSelected = () => { if (historyTabButton.getAttribute('aria-selected') === 'true') historyView.start(); };
  new MutationObserver(startWhenSelected).observe(historyTabButton, { attributes: true, attributeFilter: ['aria-selected'] });
  startWhenSelected();
  return historyView;
}

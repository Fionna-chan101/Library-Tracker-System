/**
 * Public University Library Portal (index.html) — for signed-out visitors only.
 * Shows live books and events (readable without signing in thanks to RLS "anon" policies).
 * Searching, saving or registering asks the visitor to log in first.
 * Signed-in users are sent straight to their own dashboard and never see this page.
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { escapeHtml, formatDateTime, openModal, refreshIcons, renderEmptyState, renderLoadingState } from '../core/user-interface-helpers.js';

const LOGIN_PAGE_PATH = 'pages/authentication/login.html';
const urlParameters = new URLSearchParams(window.location.search);

// Signed in already? Go to the dashboard instead of the public portal
const { data: { session } } = await supabaseClient.auth.getSession();
if (session) {
  const { data: userProfile } = await supabaseClient.from('profiles').select('user_role, account_status').eq('id', session.user.id).maybeSingle();
  if (userProfile?.account_status === 'active') {
    window.location.replace(`pages/${userProfile.user_role}/dashboard.html`);
    await new Promise(() => {}); // stop here while the browser leaves the page
  }
}

document.getElementById('current-year').textContent = new Date().getFullYear();

/** Ask the visitor to log in. returnPath is the page to open after logging in (inside /pages/). */
function showLoginPrompt(message, returnPath = '') {
  // Paths written relative to this page become full paths, so they also work when the site lives in a sub-folder
  if (returnPath && !returnPath.startsWith('/')) returnPath = new URL(returnPath, window.location.href).pathname + new URL(returnPath, window.location.href).search;
  const loginLink = returnPath ? `${LOGIN_PAGE_PATH}?return_to=${encodeURIComponent(returnPath)}` : LOGIN_PAGE_PATH;
  openModal({
    title: 'Please log in',
    bodyHtml: `<p>${escapeHtml(message)}</p><p class="text-muted">New student? Create your library account first.</p>`,
    footerHtml: `<a class="button button-secondary" href="pages/authentication/register.html">Register</a>
                 <a class="button button-primary" href="${loginLink}">Log in</a>`,
  });
}

// Hero search → log in first, then open the catalog with the search text
document.getElementById('hero-search-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const searchText = document.getElementById('hero-search-input').value.trim();
  const catalogPath = 'pages/shared/catalog.html' + (searchText ? `?search=${encodeURIComponent(searchText)}` : '');
  showLoginPrompt('Log in to search the catalog, save books and request titles.', catalogPath);
});

// Any other feature link on the portal (marked with data-requires-login) also asks to log in
document.addEventListener('click', (event) => {
  const featureLink = event.target.closest('[data-requires-login]');
  if (!featureLink) return;
  event.preventDefault();
  showLoginPrompt(featureLink.dataset.requiresLogin, featureLink.dataset.returnPath || '');
});

// Sent here from a page that needs an account
if (urlParameters.get('login_required')) {
  showLoginPrompt('Please log in to use this feature.', urlParameters.get('return_to') || '');
}

async function loadFeaturedBooks() {
  const booksGrid = document.getElementById('featured-books-grid');
  booksGrid.innerHTML = renderLoadingState('Loading books…');

  // Books with their copies, so we can count available ones
  const { data: books, error } = await supabaseClient
    .from('books')
    .select('id, title, authors, cover_image_url, shelf_location, book_items(item_status)')
    .eq('book_status', 'active')
    .order('created_at', { ascending: false })
    .limit(8);

  if (error || !books?.length) {
    booksGrid.innerHTML = renderEmptyState({ iconName: 'book', title: 'No books to show yet' });
    refreshIcons();
    return;
  }

  booksGrid.innerHTML = books.map((book) => {
    const availableCopyCount = book.book_items.filter((bookItem) => bookItem.item_status === 'available').length;
    return `
      <article class="book-card">
        <div class="book-cover">
          ${book.cover_image_url
            ? `<img src="${escapeHtml(book.cover_image_url)}" alt="Cover of ${escapeHtml(book.title)}" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'book-cover-placeholder',textContent:this.alt.replace('Cover of ','')}))">`
            : `<span class="book-cover-placeholder">${escapeHtml(book.title)}</span>`}
        </div>
        <div class="book-card-body">
          <h3 class="book-card-title">${escapeHtml(book.title)}</h3>
          <p class="book-card-author">${escapeHtml(book.authors || 'Unknown author')}</p>
          <div class="book-card-footer">
            <span class="status-badge ${availableCopyCount ? 'is-success' : 'is-warning'}">${availableCopyCount ? `${availableCopyCount} available` : 'All on loan'}</span>
          </div>
        </div>
      </article>`;
  }).join('');
}

async function loadUpcomingEvents() {
  const eventsGrid = document.getElementById('upcoming-events-grid');
  eventsGrid.innerHTML = renderLoadingState('Loading events…');

  const { data: events, error } = await supabaseClient
    .from('events')
    .select('id, event_title, event_description, event_venue, event_start, event_category')
    .eq('event_status', 'scheduled')
    .gt('event_start', new Date().toISOString())
    .order('event_start')
    .limit(3);

  if (error || !events?.length) {
    eventsGrid.innerHTML = renderEmptyState({ iconName: 'calendar-x', title: 'No upcoming events right now' });
    refreshIcons();
    return;
  }

  eventsGrid.innerHTML = events.map((libraryEvent) => {
    const eventStartDate = new Date(libraryEvent.event_start);
    return `
      <article class="card event-card">
        <div class="cluster" style="align-items:flex-start;gap:0.9rem">
          <div class="event-date-block" aria-hidden="true">
            <strong>${eventStartDate.toLocaleDateString('en-MY', { day: 'numeric', timeZone: 'Asia/Kuala_Lumpur' })}</strong>
            <small>${eventStartDate.toLocaleDateString('en-MY', { month: 'short', timeZone: 'Asia/Kuala_Lumpur' })}</small>
          </div>
          <div style="flex:1;min-width:0">
            <h3 style="margin-bottom:0.25rem">${escapeHtml(libraryEvent.event_title)}</h3>
            <p class="text-muted" style="font-size:0.85rem;margin:0">${formatDateTime(libraryEvent.event_start)} · ${escapeHtml(libraryEvent.event_venue || 'Library')}</p>
          </div>
        </div>
        <p class="text-muted" style="font-size:0.9rem;margin:0">${escapeHtml(libraryEvent.event_description || '')}</p>
        <a class="button button-secondary button-small" href="${LOGIN_PAGE_PATH}" data-requires-login="Log in to register for events and workshops." data-return-path="pages/shared/events.html" style="align-self:flex-start">Register</a>
      </article>`;
  }).join('');
}

await Promise.all([loadFeaturedBooks(), loadUpcomingEvents()]);
refreshIcons();

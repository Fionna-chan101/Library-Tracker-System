/**
 * Application shell: builds the sidebar navigation and top bar around a page's
 * <main id="main-content">, using the menu that matches the user's role.
 *
 * Usage (in a page script):
 *   const userProfile = await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'inventory', pageTitle: 'Inventory' });
 */
import { APPLICATION_NAME } from '../config/supabase-config.js';
import { requireAuthenticatedRole, signOutCurrentUser } from '../js/core/authentication-service.js';
import { escapeHtml, getInitials, icon, refreshIcons } from '../js/core/user-interface-helpers.js';

/**
 * Sidebar menu per role: one row per module (6 rows). href is relative to /pages/<folder>/.
 * pageKeys lists every page that belongs to the module, so the row stays highlighted on its sub-pages.
 */
const NAVIGATION_BY_ROLE = {
  student: [
    { label: 'My Profile', iconName: 'user-round', href: '../shared/profile.html', pageKeys: ['profile'] },
    { label: 'Catalog', iconName: 'library-big', href: '../shared/catalog.html', pageKeys: ['catalog'] },
    { label: 'Borrowing & Reservations', iconName: 'book-open-check', href: '../student/borrowings-and-reservations.html', pageKeys: ['borrowings-and-reservations'] },
    { label: 'My Fines', iconName: 'wallet', href: '../student/fines-and-payments.html', pageKeys: ['fines-and-payments'] },
    { label: 'Room Booking', iconName: 'door-open', href: '../shared/facility-map.html', pageKeys: ['facility-map'] },
    { label: 'Events & Workshops', iconName: 'calendar-days', href: '../shared/events.html', pageKeys: ['events'] },
  ],
  staff: [
    { label: 'User Management', iconName: 'users-round', href: '../staff/user-management.html', pageKeys: ['user-management', 'profile'] },
    { label: 'Catalog', iconName: 'library-big', href: '../staff/inventory.html', pageKeys: ['inventory', 'catalog', 'requests-and-reports'] },
    { label: 'Borrowing Management', iconName: 'arrow-left-right', href: '../staff/circulation-desk.html', pageKeys: ['circulation-desk'] },
    { label: 'Fine Management', iconName: 'receipt', href: '../staff/fines-management.html', pageKeys: ['fines-management'] },
    { label: 'Facility Management', iconName: 'door-open', href: '../staff/facility-management.html', pageKeys: ['facility-management', 'facility-map'] },
    { label: 'Event Management', iconName: 'calendar-cog', href: '../staff/event-management.html', pageKeys: ['event-management', 'events'] },
  ],
};

function buildSidebarHtml(userProfile, activePageKey) {
  const navigationLinks = NAVIGATION_BY_ROLE[userProfile.user_role] || [];
  let navigationHtml = '';
  for (const navigationLink of navigationLinks) {
    const isCurrent = navigationLink.pageKeys.includes(activePageKey);
    navigationHtml += `
      <a class="sidebar-link" href="${navigationLink.href}" ${isCurrent ? 'aria-current="page"' : ''}>
        ${icon(navigationLink.iconName)}<span>${escapeHtml(navigationLink.label)}</span>
      </a>`;
  }
  // The logo leads to the user's own dashboard — signed-in users never go back to the public portal
  return `
    <a class="sidebar-brand" href="../${userProfile.user_role}/dashboard.html" aria-label="Dashboard">
      <img src="../../assets/images/library-logo.png" alt="" width="38" height="38">
      <span class="sidebar-brand-name">Library Tracker</span>
    </a>
    <nav class="sidebar-navigation" aria-label="Main navigation">${navigationHtml}</nav>
    <div class="sidebar-footer">
      <button type="button" class="button button-secondary" id="sign-out-button">${icon('log-out')} Sign out</button>
    </div>`;
}

function buildTopbarHtml(userProfile, pageTitle) {
  return `
    <button type="button" class="icon-button sidebar-menu-button" id="sidebar-menu-button"
            aria-label="Open navigation menu" aria-controls="application-sidebar" aria-expanded="false">${icon('menu')}</button>
    <h1 class="topbar-title">${escapeHtml(pageTitle)}</h1>
    <a class="topbar-user" href="../shared/profile.html" aria-label="My profile: ${escapeHtml(userProfile.full_name)}">
      <span class="topbar-user-details">
        <strong>${escapeHtml(userProfile.full_name)}</strong>
        <small>${escapeHtml(userProfile.library_identifier)} · ${userProfile.user_role === 'staff' ? 'Staff' : 'Student'}</small>
      </span>
      <span class="user-avatar" aria-hidden="true">${escapeHtml(getInitials(userProfile.full_name))}</span>
    </a>`;
}

/** Mobile drawer open / close behaviour */
function setupSidebarDrawer(sidebarElement, overlayElement) {
  const menuButton = document.getElementById('sidebar-menu-button');
  const setDrawerOpen = (isOpen) => {
    sidebarElement.classList.toggle('is-open', isOpen);
    overlayElement.classList.toggle('is-visible', isOpen);
    menuButton.setAttribute('aria-expanded', String(isOpen));
    if (isOpen) sidebarElement.querySelector('a, button')?.focus();
  };
  menuButton.addEventListener('click', () => setDrawerOpen(!sidebarElement.classList.contains('is-open')));
  overlayElement.addEventListener('click', () => setDrawerOpen(false));
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') setDrawerOpen(false); });
}

/**
 * Check the role (RBAC), then draw the shell. Returns the signed-in user's profile.
 */
export async function startProtectedPage({ allowedRoles, activePageKey, pageTitle, allowInactiveAccount = false }) {
  const userProfile = await requireAuthenticatedRole(allowedRoles, { allowInactiveAccount });
  const mainContentElement = document.getElementById('main-content');

  document.title = `${pageTitle} · ${APPLICATION_NAME}`;

  // Build: skip link + sidebar + overlay + main column (top bar + page content)
  const skipLink = document.createElement('a');
  skipLink.className = 'skip-link';
  skipLink.href = '#main-content';
  skipLink.textContent = 'Skip to main content';

  const layoutElement = document.createElement('div');
  layoutElement.className = 'application-layout';
  layoutElement.innerHTML = `
    <aside class="application-sidebar" id="application-sidebar">${buildSidebarHtml(userProfile, activePageKey)}</aside>
    <div class="sidebar-overlay" aria-hidden="true"></div>
    <div class="application-main">
      <header class="application-topbar">${buildTopbarHtml(userProfile, pageTitle)}</header>
    </div>`;

  document.body.prepend(skipLink, layoutElement);
  layoutElement.querySelector('.application-main').appendChild(mainContentElement);
  mainContentElement.tabIndex = -1;
  mainContentElement.hidden = false;

  setupSidebarDrawer(layoutElement.querySelector('.application-sidebar'), layoutElement.querySelector('.sidebar-overlay'));
  document.getElementById('sign-out-button').addEventListener('click', signOutCurrentUser);
  refreshIcons();
  return userProfile;
}

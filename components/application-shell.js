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

/** Sidebar menu per role, grouped by module. href is relative to /pages/<folder>/ */
const NAVIGATION_BY_ROLE = {
  student: [
    { groupLabel: 'Overview', links: [
      { pageKey: 'dashboard', label: 'Dashboard', iconName: 'layout-dashboard', href: '../student/dashboard.html' },
    ] },
    { groupLabel: 'M1 · My Account', links: [
      { pageKey: 'profile', label: 'My Profile', iconName: 'user-round', href: '../shared/profile.html' },
      { pageKey: 'library-card', label: 'Digital Library Card', iconName: 'qr-code', href: '../shared/library-card.html' },
    ] },
    { groupLabel: 'M2 · Catalog', links: [
      { pageKey: 'catalog', label: 'Catalogue Dashboard', iconName: 'search', href: '../shared/catalog.html' },
      { pageKey: 'wishlist', label: 'Saved List', iconName: 'heart', href: '../student/wishlist.html' },
      { pageKey: 'requests-and-reports', label: 'Requests & Reports', iconName: 'message-square-warning', href: '../student/requests-and-reports.html' },
    ] },
    { groupLabel: 'M3 · Borrowing', links: [
      { pageKey: 'borrowings-and-reservations', label: 'Borrowing History & Reservations', iconName: 'book-open-check', href: '../student/borrowings-and-reservations.html' },
    ] },
    { groupLabel: 'M4 · Fines', links: [
      { pageKey: 'fines-and-payments', label: 'My Fines', iconName: 'wallet', href: '../student/fines-and-payments.html' },
    ] },
    { groupLabel: 'M5 · Facilities', links: [
      { pageKey: 'facility-map', label: 'Facility & Study Room Booking', iconName: 'map', href: '../shared/facility-map.html' },
    ] },
    { groupLabel: 'M6 · Events', links: [
      { pageKey: 'events', label: 'Events & Workshops', iconName: 'calendar-days', href: '../shared/events.html' },
    ] },
  ],
  staff: [
    { groupLabel: 'Overview', links: [
      { pageKey: 'dashboard', label: 'Staff Dashboard', iconName: 'layout-dashboard', href: '../staff/dashboard.html' },
    ] },
    { groupLabel: 'M1 · Users', links: [
      { pageKey: 'user-management', label: 'User Management', iconName: 'users-round', href: '../staff/user-management.html' },
      { pageKey: 'profile', label: 'My Profile', iconName: 'user-round', href: '../shared/profile.html' },
      { pageKey: 'library-card', label: 'Card & Clock-in', iconName: 'qr-code', href: '../shared/library-card.html' },
    ] },
    { groupLabel: 'M2 · Catalog & Inventory', links: [
      { pageKey: 'inventory', label: 'Catalogue Dashboard', iconName: 'library-big', href: '../staff/inventory.html' },
      { pageKey: 'catalog', label: 'Catalog View', iconName: 'search', href: '../shared/catalog.html' },
      { pageKey: 'requests-and-reports', label: 'Requests & Reports', iconName: 'message-square-warning', href: '../staff/requests-and-reports.html' },
    ] },
    { groupLabel: 'M3 · Circulation', links: [
      { pageKey: 'circulation-desk', label: 'Borrowing Management', iconName: 'arrow-left-right', href: '../staff/circulation-desk.html' },
    ] },
    { groupLabel: 'M4 · Fines', links: [
      { pageKey: 'fines-management', label: 'Fine Management', iconName: 'receipt', href: '../staff/fines-management.html' },
    ] },
    { groupLabel: 'M5 · Facilities', links: [
      { pageKey: 'facility-management', label: 'Facility Management', iconName: 'door-open', href: '../staff/facility-management.html' },
      { pageKey: 'facility-map', label: 'Room Availability & Map', iconName: 'map', href: '../shared/facility-map.html' },
    ] },
    { groupLabel: 'M6 · Events', links: [
      { pageKey: 'event-management', label: 'Event Management', iconName: 'calendar-cog', href: '../staff/event-management.html' },
      { pageKey: 'events', label: 'Events & Workshops', iconName: 'calendar-days', href: '../shared/events.html' },
    ] },
  ],
};

function buildSidebarHtml(userProfile, activePageKey) {
  const navigationGroups = NAVIGATION_BY_ROLE[userProfile.user_role] || [];
  const navigationHtml = navigationGroups.map((navigationGroup) => `
    <p class="sidebar-group-label">${escapeHtml(navigationGroup.groupLabel)}</p>
    ${navigationGroup.links.map((navigationLink) => `
      <a class="sidebar-link" href="${navigationLink.href}" ${navigationLink.pageKey === activePageKey ? 'aria-current="page"' : ''}>
        ${icon(navigationLink.iconName)}<span>${escapeHtml(navigationLink.label)}</span>
      </a>`).join('')}
  `).join('');

  return `
    <a class="sidebar-brand" href="../../index.html">
      <img src="../../assets/images/library-logo.png" alt="" width="38" height="38">
      <span class="sidebar-brand-name">Library Tracker<small>${userProfile.user_role === 'staff' ? 'Staff Portal' : 'Student Portal'}</small></span>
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

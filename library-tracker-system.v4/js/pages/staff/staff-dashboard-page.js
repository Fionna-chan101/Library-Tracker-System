/**
 * Staff dashboard — library-wide numbers (one RPC call) plus action lists.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate, formatDateTime, formatTime, getDayDifference,
  getLibraryTodayDateString, createLibraryTimestamp, icon, refreshIcons, renderEmptyState,
} from '../../core/user-interface-helpers.js';

const userProfile = await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'dashboard', pageTitle: 'Staff Dashboard' });
const libraryPolicies = await fetchLibraryPolicies();
const todayDateString = getLibraryTodayDateString();

document.getElementById('welcome-heading').textContent = `Welcome back, ${userProfile.full_name.split(' ')[0]}`;

/** Loads every panel. Called on page load and again whenever a related table changes (Realtime). */
async function loadStaffDashboard() {
  // Release any reservation holds that passed their pickup deadline
  await supabaseClient.rpc('expire_uncollected_reservations');

  const [statisticsResult, overdueResult, bookingsResult, reservationsResult, paymentsResult] = await Promise.all([
    supabaseClient.rpc('get_staff_dashboard_statistics'),
    supabaseClient.from('borrowings')
      .select('id, due_date, profiles!borrowings_user_id_fkey(full_name, library_identifier), book_items(item_barcode, books(title))')
      .eq('borrowing_status', 'borrowed').lt('due_date', todayDateString).order('due_date').limit(6),
    supabaseClient.from('facility_bookings')
      .select('id, booking_start, booking_end, facilities(facility_name), profiles(full_name, library_identifier)')
      .eq('booking_status', 'confirmed')
      .gte('booking_start', createLibraryTimestamp(todayDateString, 0))
      .lt('booking_start', createLibraryTimestamp(getLibraryTodayDateString(1), 0))
      .order('booking_start'),
    supabaseClient.from('reservations')
      .select('id, hold_expires_at, books(title), profiles(full_name, library_identifier), book_items(item_barcode)')
      .eq('reservation_status', 'pending').order('hold_expires_at').limit(6),
    supabaseClient.from('payment_requests')
      .select('id, payment_amount, payment_method, created_at, payment_reference, request_status, profiles(full_name)')
      .eq('request_status', 'pending').order('created_at').limit(5),
  ]);

  const libraryStatistics = statisticsResult.data || {};
  const currencyCode = libraryPolicies.currency_code;

  /* ---------- Statistic cards (each links to the page where staff act on it) ---------- */
  const statisticCards = [
    { iconName: 'library-big', value: libraryStatistics.total_titles, label: `Titles · ${libraryStatistics.total_copies} copies`, href: 'inventory.html' },
    { iconName: 'book-check', iconVariant: 'is-success', value: libraryStatistics.copies_available, label: 'Copies on the shelf', href: 'inventory.html' },
    { iconName: 'book-open', value: libraryStatistics.active_borrowings, label: 'Books on loan', href: 'circulation-desk.html#active-borrowings' },
    { iconName: 'clock-alert', iconVariant: libraryStatistics.overdue_borrowings ? 'is-danger' : 'is-success', value: libraryStatistics.overdue_borrowings, label: 'Overdue', href: 'circulation-desk.html#active-borrowings' },
    { iconName: 'bookmark', iconVariant: 'is-accent', value: libraryStatistics.pending_reservations, label: 'Pending reservations', href: 'circulation-desk.html' },
    { iconName: 'wallet', iconVariant: 'is-danger', value: formatCurrency(libraryStatistics.unpaid_fines_total, currencyCode), label: `Unpaid · ${libraryStatistics.pending_payment_requests || 0} payment request(s) to review`, href: 'fines-management.html' },
    { iconName: 'door-open', value: libraryStatistics.room_bookings_today, label: `Room bookings today · ${libraryStatistics.rooms_in_maintenance} unavailable`, href: 'facility-management.html' },
    { iconName: 'calendar-days', value: libraryStatistics.upcoming_events, label: 'Upcoming events', href: 'event-management.html' },
    { iconName: 'users-round', value: libraryStatistics.total_students, label: 'Active students', href: 'user-management.html' },
    { iconName: 'message-square-warning', iconVariant: 'is-accent', value: `${libraryStatistics.pending_acquisition_requests} / ${libraryStatistics.open_error_reports}`, label: 'Requests / error reports', href: 'requests-and-reports.html' },
  ];
  document.getElementById('staff-statistics-grid').innerHTML = statisticCards.map((statisticCard) => `
    <a class="card statistic-card" href="${statisticCard.href}">
      <span class="statistic-icon ${statisticCard.iconVariant || ''}">${icon(statisticCard.iconName)}</span>
      <span><span class="statistic-value">${escapeHtml(statisticCard.value ?? 0)}</span><br><span class="statistic-label">${escapeHtml(statisticCard.label)}</span></span>
    </a>`).join('');

  /* ---------- Lists ---------- */
  function renderList(listElementId, rows, emptyState, renderRow) {
    document.getElementById(listElementId).innerHTML = rows?.length
      ? rows.map(renderRow).join('')
      : `<li>${renderEmptyState(emptyState)}</li>`;
  }

  function renderListRow(iconName, title, meta, trailingHtml = '') {
    return `
      <li class="item-list-row">
        <span class="item-list-icon">${icon(iconName)}</span>
        <div class="item-list-content"><p class="item-list-title">${escapeHtml(title)}</p><p class="item-list-meta">${escapeHtml(meta)}</p></div>
        ${trailingHtml}
      </li>`;
  }

  renderList('overdue-borrowings-list', overdueResult.data, { iconName: 'party-popper', title: 'No overdue books' }, (borrowing) => {
    const daysLate = getDayDifference(borrowing.due_date, todayDateString);
    return renderListRow('book-x', borrowing.book_items.books.title,
      `${borrowing.profiles.full_name} (${borrowing.profiles.library_identifier}) · due ${formatDate(borrowing.due_date)}`,
      `<span class="status-badge is-danger">${daysLate}d late</span>`);
  });

  renderList('todays-bookings-list', bookingsResult.data, { iconName: 'calendar-check', title: 'No room bookings today' }, (booking) =>
    renderListRow('door-open', booking.facilities.facility_name,
      `${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)} · ${booking.profiles.full_name} (${booking.profiles.library_identifier})`));

  renderList('ready-reservations-list', reservationsResult.data, { iconName: 'bookmark', title: 'No books waiting for pickup' }, (reservation) =>
    renderListRow('bookmark-check', reservation.books.title,
      `${reservation.profiles.full_name} · copy ${reservation.book_items?.item_barcode || '—'} · hold until ${formatDateTime(reservation.hold_expires_at)}`));

  renderList('recent-payments-list', paymentsResult.data, { iconName: 'receipt', title: 'No payment requests to review' }, (payment) =>
    renderListRow('receipt', `${formatCurrency(payment.payment_amount, currencyCode)} · ${payment.profiles.full_name}`,
      `${payment.payment_reference} · sent ${formatDateTime(payment.created_at)}`));

  document.getElementById('welcome-summary').textContent =
    `${libraryStatistics.overdue_borrowings || 0} overdue loan(s), ${libraryStatistics.pending_reservations || 0} reservation(s) awaiting pickup and ${libraryStatistics.room_bookings_today || 0} room booking(s) today.`;
  refreshIcons();
}

await loadStaffDashboard();
subscribeToTableChanges({ channelName: 'staff-dashboard', tableNames: ['books', 'book_items', 'borrowings', 'reservations', 'fines', 'payment_requests', 'facilities', 'facility_bookings', 'events', 'profiles', 'acquisition_requests', 'item_error_reports'], onChange: loadStaffDashboard });

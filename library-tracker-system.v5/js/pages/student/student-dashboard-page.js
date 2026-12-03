/**
 * Student dashboard — personal summary of borrowings, fines, reservations, bookings and events.
 * Every query filters by the student's own id; RLS also blocks access to other students' rows.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  createStatusBadge, escapeHtml, getErrorMessage, showToast, fetchLibraryPolicies, formatCurrency, formatDate, formatDateTime, formatTime,
  getBorrowingDisplayStatus, getDayDifference, getLibraryTodayDateString, icon, refreshIcons, renderEmptyState, renderLoadingState,
} from '../../core/user-interface-helpers.js';

const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'dashboard', pageTitle: 'Dashboard' });
const libraryPolicies = await fetchLibraryPolicies();

document.getElementById('welcome-heading').textContent = `Hello, ${userProfile.full_name.split(' ')[0]}!`;
document.getElementById('current-borrowings-list').innerHTML = renderLoadingState();


/** Loads every panel. Called on page load and again whenever a related table changes (Realtime). */
async function loadStudentDashboard() {
  const nowIsoString = new Date().toISOString();
  // Load everything at the same time
  const [borrowingsResult, reservationsResult, finesResult, bookingsResult, registrationsResult, libraryMessagesResult] = await Promise.all([
    supabaseClient.from('borrowings')
      .select('id, due_date, borrowing_status, renewal_count, book_items(item_barcode, books(title, authors, cover_image_url))')
      .eq('user_id', userProfile.id).eq('borrowing_status', 'borrowed').order('due_date'),
    supabaseClient.from('reservations')
      .select('id, reservation_status, hold_expires_at, books(title)')
      .eq('user_id', userProfile.id).eq('reservation_status', 'pending'),
    supabaseClient.from('fines').select('fine_amount').eq('user_id', userProfile.id).eq('fine_status', 'unpaid'),
    supabaseClient.from('facility_bookings')
      .select('id, booking_start, booking_end, facilities(facility_name)')
      .eq('user_id', userProfile.id).eq('booking_status', 'confirmed').gt('booking_end', nowIsoString).order('booking_start').limit(5),
    supabaseClient.from('event_registrations')
      .select('id, events!inner(event_title, event_start, event_venue, event_status, cancellation_reason)')
      .eq('user_id', userProfile.id).eq('registration_status', 'registered').gt('events.event_start', nowIsoString).limit(5),
    // Messages from the library ("Inform Students" in flowcharts 5.3 Staff and 5.4 Staff)
    supabaseClient.from('user_notifications')
      .select('id, notification_title, notification_message, created_at')
      .eq('user_id', userProfile.id).eq('is_read', false).order('created_at', { ascending: false }).limit(10),
  ]);

  const currentBorrowings = borrowingsResult.data || [];
  const activeReservations = reservationsResult.data || [];
  const unpaidFineTotal = (finesResult.data || []).reduce((total, fine) => total + Number(fine.fine_amount), 0);
  const upcomingBookings = bookingsResult.data || [];
  const upcomingRegistrations = (registrationsResult.data || []).filter((registration) => registration.events.event_status === 'scheduled');
  const cancelledEventRegistrations = (registrationsResult.data || []).filter((registration) => registration.events.event_status === 'cancelled');
  const libraryMessages = libraryMessagesResult.data || [];

  const overdueBorrowings = currentBorrowings.filter((borrowing) => getBorrowingDisplayStatus(borrowing) === 'overdue');
  const readyReservations = activeReservations;

  /* ---------- Statistic cards ---------- */
  function renderStatisticCard({ iconName, iconVariant = '', value, label, href }) {
    return `
      <a class="card statistic-card" href="${href}">
        <span class="statistic-icon ${iconVariant}">${icon(iconName)}</span>
        <span><span class="statistic-value">${value}</span><br><span class="statistic-label">${label}</span></span>
      </a>`;
  }
  document.getElementById('student-statistics-grid').innerHTML = [
    renderStatisticCard({ iconName: 'book-open', value: `${currentBorrowings.length}/${libraryPolicies.maximum_active_borrowings}`, label: 'Books borrowed', href: 'borrowings-and-reservations.html' }),
    renderStatisticCard({ iconName: 'clock-alert', iconVariant: overdueBorrowings.length ? 'is-danger' : 'is-success', value: overdueBorrowings.length, label: 'Overdue books', href: 'borrowings-and-reservations.html' }),
    renderStatisticCard({ iconName: 'bookmark', iconVariant: 'is-accent', value: activeReservations.length, label: 'Pending reservations (collect at the desk)', href: 'borrowings-and-reservations.html#reservations' }),
    renderStatisticCard({ iconName: 'wallet', iconVariant: unpaidFineTotal ? 'is-danger' : 'is-success', value: formatCurrency(unpaidFineTotal, libraryPolicies.currency_code), label: 'Unpaid fines', href: 'fines-and-payments.html' }),
  ].join('');

  /* ---------- Current borrowings ---------- */
  const borrowingsListElement = document.getElementById('current-borrowings-list');
  if (!currentBorrowings.length) {
    borrowingsListElement.innerHTML = renderEmptyState({
      iconName: 'book-open', title: 'No books borrowed', message: 'Find something to read in the catalog.',
      actionHtml: '<a class="button button-secondary button-small" href="../shared/catalog.html">Explore Catalog</a>',
    });
  } else {
    borrowingsListElement.innerHTML = `<ul class="item-list">${currentBorrowings.map((borrowing) => {
      const book = borrowing.book_items.books;
      const displayStatus = getBorrowingDisplayStatus(borrowing);
      const daysUntilDue = getDayDifference(getLibraryTodayDateString(), borrowing.due_date);
      const dueText = daysUntilDue < 0 ? `${Math.abs(daysUntilDue)} day(s) overdue` : daysUntilDue === 0 ? 'Due today' : `Due in ${daysUntilDue} day(s)`;
      return `
        <li class="item-list-row">
          <span class="item-list-icon">${icon('book')}</span>
          <div class="item-list-content">
            <p class="item-list-title">${escapeHtml(book.title)}</p>
            <p class="item-list-meta">${dueText} · ${formatDate(borrowing.due_date)}</p>
          </div>
          ${createStatusBadge(displayStatus)}
        </li>`;
    }).join('')}</ul>`;
  }

  /* ---------- Notifications (built from the data above) ---------- */
  const notifications = [];
  overdueBorrowings.forEach((borrowing) => notifications.push({
    iconName: 'triangle-alert', title: `Overdue: ${borrowing.book_items.books.title}`,
    meta: `Was due ${formatDate(borrowing.due_date)}. Fines grow by ${formatCurrency(libraryPolicies.overdue_fine_per_day, libraryPolicies.currency_code)} a day.`,
  }));
  readyReservations.forEach((reservation) => notifications.push({
    iconName: 'bell-ring', title: `Reserved for you: ${reservation.books.title}`,
    meta: `Collect at the counter before ${formatDateTime(reservation.hold_expires_at)}.`,
  }));
  if (unpaidFineTotal > 0) notifications.push({
    iconName: 'wallet', title: `You have ${formatCurrency(unpaidFineTotal, libraryPolicies.currency_code)} in unpaid fines`, meta: 'Send a payment request from My Fines.',
  });
  libraryMessages.forEach((libraryMessage) => notifications.push({
    iconName: 'megaphone', title: libraryMessage.notification_title,
    meta: `${libraryMessage.notification_message} (${formatDateTime(libraryMessage.created_at)})`,
  }));
  document.getElementById('mark-notifications-read-button').hidden = libraryMessages.length === 0;
  cancelledEventRegistrations.forEach((registration) => notifications.push({
    iconName: 'calendar-x', title: `Event cancelled: ${registration.events.event_title}`,
    meta: `Was scheduled for ${formatDateTime(registration.events.event_start)}.${registration.events.cancellation_reason ? ` Reason: ${registration.events.cancellation_reason}` : ''}`,
  }));
  currentBorrowings.filter((borrowing) => getBorrowingDisplayStatus(borrowing) === 'due_soon').forEach((borrowing) => notifications.push({
    iconName: 'clock', title: `Due soon: ${borrowing.book_items.books.title}`, meta: `Due ${formatDate(borrowing.due_date)} — renew it if you need more time.`,
  }));

  document.getElementById('notifications-list').innerHTML = notifications.length
    ? notifications.map((notification) => `
        <li class="item-list-row">
          <span class="item-list-icon">${icon(notification.iconName)}</span>
          <div class="item-list-content"><p class="item-list-title">${escapeHtml(notification.title)}</p><p class="item-list-meta">${escapeHtml(notification.meta)}</p></div>
        </li>`).join('')
    : `<li>${renderEmptyState({ iconName: 'bell', title: 'All caught up', message: 'No alerts right now.' })}</li>`;

  /* ---------- Upcoming bookings & events ---------- */
  const upcomingItems = [
    ...upcomingBookings.map((booking) => ({
      startTime: booking.booking_start, iconName: 'door-open', title: booking.facilities.facility_name,
      meta: `${formatDate(booking.booking_start)} · ${formatTime(booking.booking_start)}–${formatTime(booking.booking_end)}`,
    })),
    ...upcomingRegistrations.map((registration) => ({
      startTime: registration.events.event_start, iconName: 'calendar-days', title: registration.events.event_title,
      meta: `${formatDateTime(registration.events.event_start)} · ${registration.events.event_venue || 'Library'}`,
    })),
  ].sort((firstItem, secondItem) => new Date(firstItem.startTime) - new Date(secondItem.startTime));

  document.getElementById('upcoming-schedule-list').innerHTML = upcomingItems.length
    ? upcomingItems.map((upcomingItem) => `
        <li class="item-list-row">
          <span class="item-list-icon">${icon(upcomingItem.iconName)}</span>
          <div class="item-list-content"><p class="item-list-title">${escapeHtml(upcomingItem.title)}</p><p class="item-list-meta">${escapeHtml(upcomingItem.meta)}</p></div>
        </li>`).join('')
    : `<li>${renderEmptyState({ iconName: 'calendar', title: 'Nothing scheduled', message: 'Book a room or join an event.' })}</li>`;

  document.getElementById('welcome-summary').textContent = notifications.length
    ? `You have ${notifications.length} item(s) that need your attention.`
    : "Everything's in order. Happy reading!";
  refreshIcons();
}

await loadStudentDashboard();
subscribeToTableChanges({ channelName: 'student-dashboard', tableNames: ['borrowings', 'reservations', 'fines', 'facility_bookings', 'event_registrations', 'events', 'user_notifications'], onChange: loadStudentDashboard });

document.getElementById('mark-notifications-read-button').addEventListener('click', async () => {
  const { error } = await supabaseClient.rpc('mark_my_notifications_read');
  if (error) return showToast(getErrorMessage(error), 'error');
  loadStudentDashboard();
});

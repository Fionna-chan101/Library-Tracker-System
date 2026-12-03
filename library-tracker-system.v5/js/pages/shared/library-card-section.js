/**
 * Module 1 — Digital Library Card section of the My Profile page (flowchart 1.5 Student and 1.5 Staff).
 *
 * Start → Open Digital Library Card
 *   → Retrieve User Profile and Unique User Identifier
 *   → Decision: Existing QR Card Available?
 *        Yes → Retrieve Existing QR Card
 *        No  → Generate Unique Scannable QR Code → Associate QR Code with User Profile
 *   → Display Digital Library Card
 * Student chart: → Decision: Staff Scans QR Code?  (the scan happens on the staff device:
 *                  see "Desk scan" in staff/user-management-page.js) → End
 * Staff chart:   → Decision: Clock-in?  Yes → Update start time → Display clock-in time
 *                                       No  → Update end time   → Display clock-out time → End
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { isStaffProfile } from '../../core/authentication-service.js';
import { buildLibraryCardQrText } from '../../core/qr-code-helpers.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import {
  formatDate, formatTime, getErrorMessage, icon, refreshIcons, renderEmptyState, setButtonLoading, showToast,
} from '../../core/user-interface-helpers.js';

/** Draws the card (and, for staff, the clock-in panel) inside the My Profile page. */
export async function startLibraryCardSection(userProfile) {
  const isStaffUser = isStaffProfile(userProfile);

  /* ================= Library card (both charts) ================= */

  async function openDigitalLibraryCard() {
    const statusElement = document.getElementById('library-card-status');

    // Step: Retrieve User Profile and Unique User Identifier
    //  + Decision: Existing QR Card Available?  (the database function runs both branches; see 04-library-business-functions.sql)
    const { data: libraryCardResult, error } = await supabaseClient.rpc('get_or_create_library_card_code');
    if (error) {
      statusElement.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load your library card', message: getErrorMessage(error) });
      refreshIcons();
      return;
    }

    if (libraryCardResult.was_generated) {
      // No → Generate Unique Scannable QR Code → Associate QR Code with User Profile (done on the server)
      showToast('Your new library card has been created.');
    }
    // Yes → Retrieve Existing QR Card (nothing more to do: the stored code was returned)

    // Output: Display Digital Library Card
    displayDigitalLibraryCard(libraryCardResult.library_card_code);
  }

  function displayDigitalLibraryCard(libraryCardCode) {
    document.getElementById('library-card').hidden = false;
    document.getElementById('library-card-name').textContent = userProfile.full_name;
    document.getElementById('library-card-identifier').textContent = userProfile.library_identifier;
    document.getElementById('library-card-programme').textContent = isStaffUser ? 'Library Staff' : (userProfile.programme || '');
    document.getElementById('card-role-badge').textContent = isStaffUser ? 'Staff' : 'Student';
    document.getElementById('library-card-code-text').textContent = `Card number ${libraryCardCode}`;

    const qrContainerElement = document.getElementById('library-card-qr');
    const drawQrCode = () => {
      qrContainerElement.innerHTML = '';
      // QRCode comes from qrcodejs (loaded in the page <head>)
      new window.QRCode(qrContainerElement, {
        text: buildLibraryCardQrText(libraryCardCode), width: 220, height: 220,
        colorDark: '#27363a', colorLight: '#ffffff', correctLevel: window.QRCode.CorrectLevel.M,
      });
    };
    if (window.QRCode) drawQrCode(); else window.addEventListener('load', drawQrCode, { once: true });
  }

  document.getElementById('print-card-button').addEventListener('click', () => window.print());

  /* ================= Flowchart 1.5 Staff: Clock-in? ================= */

  let isCurrentlyClockedIn = false;

  async function loadClockStatus() {
    const { data: recentShifts, error } = await supabaseClient.from('staff_attendance')
      .select('id, start_time, end_time').eq('staff_id', userProfile.id).order('start_time', { ascending: false }).limit(5);
    if (error) return showToast(getErrorMessage(error), 'error');

    isCurrentlyClockedIn = Boolean(recentShifts[0] && !recentShifts[0].end_time);
    const clockButton = document.getElementById('clock-button');
    clockButton.querySelector('span').textContent = isCurrentlyClockedIn ? 'Clock out' : 'Clock in';
    const statusBadge = document.getElementById('clock-status-badge');
    statusBadge.className = `status-badge ${isCurrentlyClockedIn ? 'is-success' : 'is-neutral'}`;
    statusBadge.textContent = isCurrentlyClockedIn ? `On shift since ${formatTime(recentShifts[0].start_time)}` : 'Not clocked in';

    document.getElementById('recent-shifts-list').innerHTML = recentShifts.length
      ? recentShifts.map((shift) => `
          <li class="item-list-row">
            <span class="item-list-icon">${icon('clock')}</span>
            <div class="item-list-content">
              <p class="item-list-title">${formatDate(shift.start_time)}</p>
              <p class="item-list-meta">${formatTime(shift.start_time)} – ${shift.end_time ? formatTime(shift.end_time) : 'now'}</p>
            </div>
          </li>`).join('')
      : `<li class="text-muted">No shifts recorded yet.</li>`;
    refreshIcons();
  }

  async function handleClockButton(event) {
    const clockButton = event.currentTarget;
    setButtonLoading(clockButton, true, 'Saving…');
    // Decision: Clock-in?  (the server decides from the open shift, so two tabs can't clock in twice)
    const { data: clockResult, error } = await supabaseClient.rpc('record_staff_clock_event');
    setButtonLoading(clockButton, false);
    if (error) return showToast(getErrorMessage(error), 'error');

    const resultTextElement = document.getElementById('clock-result-text');
    if (clockResult.clock_action === 'clock_in') {
      // Yes → Update start time → Display clock-in time
      resultTextElement.textContent = `Clocked in at ${formatTime(clockResult.start_time)}.`;
      showToast(`Clock-in time: ${formatTime(clockResult.start_time)}`);
    } else {
      // No → Update end time → Display clock-out time
      resultTextElement.textContent = `Clocked out at ${formatTime(clockResult.end_time)} (shift started ${formatTime(clockResult.start_time)}).`;
      showToast(`Clock-out time: ${formatTime(clockResult.end_time)}`);
    }
    await loadClockStatus();
  }

  /* ================= Start ================= */
  await openDigitalLibraryCard();

  if (isStaffUser) {
    document.getElementById('library-card-intro').textContent = 'Your staff card. Use the button below to clock in when your shift starts and clock out when it ends.';
    document.getElementById('staff-clock-panel').hidden = false;
    document.getElementById('clock-button').addEventListener('click', handleClockButton);
    await loadClockStatus();
    subscribeToTableChanges({ channelName: 'staff-clock', tableNames: ['staff_attendance'], onChange: loadClockStatus });
  }
  refreshIcons();
}

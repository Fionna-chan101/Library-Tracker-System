/**
 * Module 1 — My Profile. Implements these flowcharts:
 *   1.2 Student  View User Profile   (Account active? → details, or warning banner)
 *   1.3 Student  Edit User Profile   (also used by staff for their own profile)
 *   1.4 Student  Delete account      (unreturned books / unpaid fines check → confirm → delete → log out)
 *   1.5          Digital Library Card (second tab; see library-card-section.js)
 * Start: "Student Opens User Management" = opening this page.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { startLibraryCardSection } from './library-card-section.js';
import {
  attachPasswordStrengthChecklist, isStaffProfile, isStrongPassword, signOutCurrentUser, updateCurrentUserPassword,
} from '../../core/authentication-service.js';
import {
  checkUnreturnedBooksOrUnpaidFines, deleteUserAccount, showFieldValidationErrors, validateProfileDetails,
} from '../../core/user-account-service.js';
import {
  confirmAction, createFormSubmissionWaiter, escapeHtml, formatCurrency, formatDate, getErrorMessage, getInitials, icon,
  refreshIcons, setButtonLoading, setupTabs, showToast,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadMyProfileHistory } from '../../core/history-sources.js';

// Start → Student Opens User Management → Select View User Profile
// allowInactiveAccount: this page itself shows the warning banner for inactive accounts (flowchart 1.2)
let userProfile = await startProtectedPage({ activePageKey: 'profile', pageTitle: 'My Profile', allowInactiveAccount: true });
const isStaffUser = isStaffProfile(userProfile);
document.querySelectorAll('[data-student-only]').forEach((studentOnlyElement) => { studentOnlyElement.hidden = isStaffUser; });

/* =====================================================================
   Flowchart 1.2 Student — View User Profile
   Account active?  Yes → Retrieve User Profile and Account Status → Display User Profile Details → End
                    No  → Display Warning banner → End
   ===================================================================== */
async function viewUserProfileFlow() {
  // Step: Retrieve User Profile and Account Status (fresh copy)
  const { data: latestProfile, error } = await supabaseClient.from('profiles').select('*').eq('id', userProfile.id).single();
  if (error) return showToast(getErrorMessage(error), 'error');
  userProfile = latestProfile;

  // Step: Decision - Account active?
  if (userProfile.account_status !== 'active') {
    // No → Display Warning banner → End
    const warningBanner = document.getElementById('account-warning-banner');
    warningBanner.innerHTML = `${icon('shield-alert')}<div><p><strong>Your account is ${escapeHtml(userProfile.account_status)}.</strong></p>
      <p>Your profile can't be shown or changed. Please contact the library counter.</p></div>`;
    warningBanner.hidden = false;
    document.getElementById('profile-tabs').hidden = true;
    document.getElementById('profile-content').hidden = true;
    document.getElementById('library-card-panel').hidden = true;
    refreshIcons();
    return;
  }

  // Yes → Display User Profile Details → End
  document.getElementById('account-warning-banner').hidden = true;
  document.getElementById('profile-tabs').hidden = false;
  const isCardTabOpen = document.getElementById('library-card-tab').getAttribute('aria-selected') === 'true';
  document.getElementById('profile-content').hidden = isCardTabOpen;
  document.getElementById('library-card-panel').hidden = !isCardTabOpen;
  displayUserProfileDetails();
}

/** Output: Display User Profile Details */
function displayUserProfileDetails() {
  document.getElementById('profile-details-list').innerHTML = `
    <dt>Full name</dt><dd>${escapeHtml(userProfile.full_name)}</dd>
    <dt>ID</dt><dd>${escapeHtml(userProfile.library_identifier)}</dd>
    <dt>Email</dt><dd>${escapeHtml(userProfile.email)}</dd>
    <dt>Phone</dt><dd>${escapeHtml(userProfile.phone_number || '—')}</dd>
    ${isStaffUser ? '' : `
      <dt>Faculty</dt><dd>${escapeHtml(userProfile.faculty || '—')}</dd>
      <dt>Programme</dt><dd>${escapeHtml(userProfile.programme || '—')}</dd>
      <dt>Year of study</dt><dd>${escapeHtml(userProfile.year_of_study || '—')}</dd>`}
    <dt>Account status</dt><dd>${escapeHtml(userProfile.account_status)}</dd>
    <dt>Member since</dt><dd>${formatDate(userProfile.created_at)}</dd>`;
  document.getElementById('profile-avatar').textContent = getInitials(userProfile.full_name);
  document.getElementById('profile-name-heading').textContent = userProfile.full_name;
  document.getElementById('profile-role-text').textContent = `${isStaffUser ? 'Library Staff' : 'Student'} · ${userProfile.library_identifier}`;
  refreshIcons();
}

/* =====================================================================
   Flowchart 1.3 Student — Edit User Profile
   Select edit User Profile → Display profile → [loop] Enter new user details → All details valid?
     No  → Display Validation Error → back to "Enter new user details"
     Yes → Update User Profile and Account Status → Display User Profile Details → End
   ===================================================================== */
const profileForm = document.getElementById('profile-form');
const profileFormWaiter = createFormSubmissionWaiter(profileForm);
let isEditFlowRunning = false;

function fillEditForm() {
  document.getElementById('full-name-input').value = userProfile.full_name;
  document.getElementById('library-identifier-input').value = userProfile.library_identifier;
  document.getElementById('phone-number-input').value = userProfile.phone_number || '';
  document.getElementById('faculty-input').value = userProfile.faculty || '';
  document.getElementById('programme-input').value = userProfile.programme || '';
  document.getElementById('year-of-study-select').value = userProfile.year_of_study || '';
}

async function editUserProfileFlow() {
  if (isEditFlowRunning) return;
  isEditFlowRunning = true;
  // Step: Display profile (pre-filled form)
  fillEditForm();
  showFieldValidationErrors(profileForm, {});
  document.getElementById('edit-profile-card').hidden = false;
  document.getElementById('profile-details-card').hidden = true;
  document.getElementById('full-name-input').focus();

  while (true) {
    // Input: Enter new user details
    const newUserDetails = await profileFormWaiter.nextSubmission();
    if (newUserDetails === null) break; // Cancel → End

    // Step: Decision - All details valid?
    const validationErrors = validateProfileDetails(newUserDetails, { isStudentProfile: !isStaffUser });
    showFieldValidationErrors(profileForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to input
      document.getElementById('edit-profile-message').innerHTML = `<div class="notice is-danger" style="margin-bottom:1rem">${icon('circle-alert')}<p>Please fix the highlighted fields.</p></div>`;
      refreshIcons();
      continue;
    }
    document.getElementById('edit-profile-message').innerHTML = '';

    // Yes → Update User Profile and Account Status (students can't change their status; a trigger keeps it)
    const profileUpdates = { full_name: newUserDetails.full_name, phone_number: newUserDetails.phone_number || null };
    if (!isStaffUser) Object.assign(profileUpdates, { faculty: newUserDetails.faculty, programme: newUserDetails.programme, year_of_study: Number(newUserDetails.year_of_study) });
    const saveButton = document.getElementById('save-profile-button');
    setButtonLoading(saveButton, true, 'Updating…');
    const { data: savedProfile, error } = await supabaseClient.from('profiles').update(profileUpdates).eq('id', userProfile.id).select('*').single();
    setButtonLoading(saveButton, false);
    if (error) { showToast(getErrorMessage(error), 'error'); continue; }

    // Output: Display User Profile Details → End
    userProfile = savedProfile;
    showToast('Profile updated.');
    break;
  }
  document.getElementById('edit-profile-card').hidden = true;
  document.getElementById('profile-details-card').hidden = false;
  displayUserProfileDetails();
  isEditFlowRunning = false;
}

document.getElementById('edit-profile-button').addEventListener('click', editUserProfileFlow);
// Cancel ends this edit (the flow ends without saving); Edit can start it again
document.getElementById('cancel-edit-button').addEventListener('click', () => profileFormWaiter.cancelPendingSubmission());

/* =====================================================================
   Flowchart 1.4 Student — Delete account
   Select delete account → Retrieve prefer delete User Profile → Check unreturned books or unpaid fines?
     Yes → Display "Cannot delete" → back to "Select delete account"
     No  → Confirm delete account?  No → Display Account Deletion Error → back to "Select delete account"
                                    Yes → Account deleted → Display "Account Deleted" and Logs out → End
   "Back to Select delete account" = the Delete button stays available.
   ===================================================================== */
async function deleteAccountFlow(event) {
  const deleteButton = event.currentTarget;
  const messageElement = document.getElementById('delete-account-message');
  const showDeleteMessage = (message, variant) => {
    messageElement.innerHTML = `<div class="notice ${variant}" style="margin-bottom:0.75rem">${icon(variant === 'is-danger' ? 'circle-alert' : 'info')}<p>${message}</p></div>`;
    refreshIcons();
  };

  // Step: Retrieve prefer delete User Profile + Decision: Check unreturned books or unpaid fines?
  setButtonLoading(deleteButton, true, 'Checking…');
  let blockingItems;
  try {
    blockingItems = await checkUnreturnedBooksOrUnpaidFines(userProfile.id);
  } catch (checkError) {
    setButtonLoading(deleteButton, false);
    return showToast(getErrorMessage(checkError), 'error');
  }
  setButtonLoading(deleteButton, false);

  if (blockingItems.has_unreturned_books_or_unpaid_fines) {
    // Yes → Display "Cannot delete" → back to Select delete account
    return showDeleteMessage(`<strong>Cannot delete.</strong> You have ${blockingItems.unreturned_book_count} unreturned book(s) and
      ${blockingItems.unpaid_fine_count} unpaid fine(s) (${formatCurrency(blockingItems.unpaid_fine_total)}). Return the books and pay the fines first.`, 'is-danger');
  }

  // No → Decision: Confirm delete account?
  const isDeleteConfirmed = await confirmAction({
    title: 'Confirm delete account?',
    message: 'You will be signed out and can no longer use the account. Your history (borrowings, fines, bookings, events) is kept, and you can reactivate the account later by signing in again. Pending reservations, future room bookings and upcoming event registrations are cancelled.',
    confirmLabel: 'Delete my account', isDanger: true,
  });
  if (!isDeleteConfirmed) {
    // No → Display Account Deletion Error → back to Select delete account
    return showDeleteMessage('Account deletion cancelled — your account was not deleted.', 'is-warning');
  }

  // Yes → Account deleted (soft delete: the database re-checks the books/fines rule and deactivates the account)
  setButtonLoading(deleteButton, true, 'Deleting…');
  const deletionResult = await deleteUserAccount(userProfile.id);
  setButtonLoading(deleteButton, false);
  if (deletionResult.step === 'display_cannot_delete') return showDeleteMessage('<strong>Cannot delete.</strong> You still have books or unpaid fines.', 'is-danger');
  if (!deletionResult.isSuccessful) return showToast(deletionResult.message, 'error');

  // Output: Display "Account Deleted" and Logs out → End
  showToast('Account Deleted. Signing you out…');
  setTimeout(signOutCurrentUser, 1500);
}
document.getElementById('delete-account-button').addEventListener('click', deleteAccountFlow);

/* ---------------- Change password (re-check the current password first) ---------------- */
attachPasswordStrengthChecklist(document.getElementById('new-password-input'), document.getElementById('new-password-rules'));
document.getElementById('change-password-form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const currentPassword = document.getElementById('current-password-input').value;
  const newPassword = document.getElementById('new-password-input').value;
  if (!isStrongPassword(newPassword)) return showToast('The new password does not meet all requirements.', 'error');
  if (newPassword !== document.getElementById('confirm-new-password-input').value) return showToast('New passwords do not match.', 'error');

  const changePasswordButton = document.getElementById('change-password-button');
  setButtonLoading(changePasswordButton, true, 'Updating…');
  try {
    const { error: verifyError } = await supabaseClient.auth.signInWithPassword({ email: userProfile.email, password: currentPassword });
    if (verifyError) throw new Error('Your current password is incorrect.');
    await updateCurrentUserPassword(newPassword);
    event.target.reset();
    showToast('Password updated.');
  } catch (passwordError) {
    showToast(getErrorMessage(passwordError), 'error');
  } finally {
    setButtonLoading(changePasswordButton, false);
  }
});

/* ---------------- Start ---------------- */
const { selectTab } = setupTabs(document.getElementById('profile-tabs'));
const libraryCardTab = document.getElementById('library-card-tab');
if (isStaffUser) libraryCardTab.textContent = 'Card & Clock-in';
document.getElementById('open-card-button').addEventListener('click', () => selectTab(libraryCardTab));
if (window.location.hash === '#card') selectTab(libraryCardTab);
// History tab (Module 1): your sign-ins, profile and password changes, account deletion / reactivation
startHistoryTab({ loadHistoryItems: () => loadMyProfileHistory({ userId: userProfile.id }), realtimeTables: ['account_activity'] });
await viewUserProfileFlow();
if (userProfile.account_status === 'active') await startLibraryCardSection(userProfile);

// Real-time: if staff change this account (e.g. suspend it), run flowchart 1.2 again — unless the user is editing
subscribeToTableChanges({
  channelName: 'my-profile',
  tableNames: ['profiles'],
  onChange: async () => { if (!isEditFlowRunning) await viewUserProfileFlow(); },
});

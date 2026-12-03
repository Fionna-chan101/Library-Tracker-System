/**
 * Module 1 (Staff) — User Management. Implements these flowcharts:
 *   1.1 Staff  Add New User
 *   1.2 Staff  View User Profile
 *   1.3 Staff  Edit User Profile
 *   1.4 Staff  Delete Account (soft delete: the account is deactivated and can be reactivated with its history)
 *   + the History tab
 *   1.5 (Student chart, staff side)  Staff Scans QR Code? → Retrieve Linked User Account → Display Account Details for Checkout
 * Start of every chart: "Staff Opens User Management" = this page loading (staff only).
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { retrieveLinkedUserAccount, startQrScanner } from '../../core/qr-code-helpers.js';
import {
  createUserAccount, deleteUserAccount, checkUnreturnedBooksOrUnpaidFines, reactivateUserAccount, showFieldValidationErrors, validateProfileDetails,
} from '../../core/user-account-service.js';
import { cleanSearchText } from '../../core/catalog-helpers.js';
import {
  confirmAction, createFormSubmissionWaiter, createStatusBadge, escapeHtml, fetchLibraryPolicies, formatCurrency, formatDate,
  getBorrowingDisplayStatus, getErrorMessage, getInitials, icon, openModal, refreshIcons, renderEmptyState, renderLoadingState,
  setButtonLoading, setupTabs, showToast, waitForAnswerButton,
} from '../../core/user-interface-helpers.js';
import { startHistoryTab } from '../../core/history-view.js';
import { loadAllUsersHistory } from '../../core/history-sources.js';

// Start → Staff Opens User Management
const staffProfile = await startProtectedPage({ allowedRoles: ['staff'], activePageKey: 'user-management', pageTitle: 'User Management' });
const libraryPolicies = await fetchLibraryPolicies();
const usersTableContainer = document.getElementById('users-table-container');
let loadedUsers = [];
let stopCameraScanner = null;

const { selectTab } = setupTabs(document.getElementById('user-management-tabs'), (tabKey) => { if (tabKey !== 'scan') stopCamera(); });
if (window.location.hash === '#scan') selectTab(document.getElementById('scan-tab'));

/* =====================================================================
   All users list (where staff "Select edit User Profile" / "Select delete account")
   ===================================================================== */
async function loadUsers() {
  usersTableContainer.innerHTML = renderLoadingState('Loading users…');
  let usersQuery = supabaseClient.from('profiles').select('*').order('created_at', { ascending: false }).limit(300);
  const roleFilter = document.getElementById('role-filter-select').value;
  const statusFilter = document.getElementById('status-filter-select').value;
  if (roleFilter) usersQuery = usersQuery.eq('user_role', roleFilter);
  if (statusFilter) usersQuery = usersQuery.eq('account_status', statusFilter);

  const { data, error } = await usersQuery;
  if (error) { usersTableContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: 'Could not load users', message: getErrorMessage(error) }); return refreshIcons(); }
  loadedUsers = data;

  usersTableContainer.innerHTML = loadedUsers.length ? `
    <table class="data-table is-responsive">
      <caption class="visually-hidden">Library users</caption>
      <thead><tr><th scope="col">Name</th><th scope="col">ID</th><th scope="col">Role</th><th scope="col">Status</th><th scope="col">Joined</th><th scope="col"><span class="visually-hidden">Actions</span></th></tr></thead>
      <tbody>${loadedUsers.map((user) => `
        <tr>
          <td data-label="Name"><span class="table-primary-text">${escapeHtml(user.full_name)}</span><br><small>${escapeHtml(user.email)}</small></td>
          <td data-label="ID">${escapeHtml(user.library_identifier)}</td>
          <td data-label="Role">${user.user_role === 'staff' ? '<span class="chip">Staff</span>' : 'Student'}</td>
          <td data-label="Status">${createStatusBadge(user.account_status)}</td>
          <td data-label="Joined">${formatDate(user.created_at)}</td>
          <td class="table-actions">
            <button class="button button-ghost button-small" data-view-user="${user.id}">${icon('eye')} View</button>
            <button class="button button-secondary button-small" data-edit-user="${user.id}">${icon('pencil')} Edit</button>
            ${user.account_status === 'deactivated'
              ? `<button class="button button-secondary button-small" data-reactivate-user="${user.id}" aria-label="Reactivate account of ${escapeHtml(user.full_name)}">${icon('rotate-ccw')} Reactivate</button>`
              : `<button class="button button-ghost button-small" data-delete-user="${user.id}" aria-label="Delete account of ${escapeHtml(user.full_name)}">${icon('trash-2')} Delete</button>`}
          </td>
        </tr>`).join('')}
      </tbody>
    </table>` : renderEmptyState({ iconName: 'users-round', title: 'No users found' });
  refreshIcons();
}

usersTableContainer.addEventListener('click', (event) => {
  const viewButton = event.target.closest('[data-view-user]');
  const editButton = event.target.closest('[data-edit-user]');
  const deleteButton = event.target.closest('[data-delete-user]');
  const reactivateButton = event.target.closest('[data-reactivate-user]');
  if (viewButton) displayUserProfileDetailsModal(viewButton.dataset.viewUser);
  if (editButton) editUserProfileFlow(editButton.dataset.editUser);
  if (deleteButton) deleteAccountFlow(deleteButton.dataset.deleteUser);
  if (reactivateButton) reactivateAccountFlow(reactivateButton.dataset.reactivateUser);
});

/* =====================================================================
   Shared: Retrieve User Profile and Account Status → Display User Profile Details
   ===================================================================== */
async function retrieveUserProfileAndAccountStatus(userId) {
  const [profileResult, borrowingsResult, finesResult, readyReservationsResult] = await Promise.all([
    supabaseClient.from('profiles').select('*').eq('id', userId).single(),
    supabaseClient.from('borrowings').select('id, due_date, borrowing_status, book_items(item_barcode, books(title))')
      .eq('user_id', userId).eq('borrowing_status', 'borrowed').order('due_date'),
    supabaseClient.from('fines').select('fine_amount').eq('user_id', userId).eq('fine_status', 'unpaid'),
    supabaseClient.from('reservations').select('id, books(title)').eq('user_id', userId).eq('reservation_status', 'pending'),
  ]);
  if (profileResult.error) throw profileResult.error;
  return {
    profile: profileResult.data,
    activeBorrowings: borrowingsResult.data || [],
    unpaidFineTotal: (finesResult.data || []).reduce((total, fine) => total + Number(fine.fine_amount), 0),
    readyReservations: readyReservationsResult.data || [],
  };
}

function renderUserProfileDetailsHtml({ profile, activeBorrowings, unpaidFineTotal, readyReservations }, { showCheckoutActions = true } = {}) {
  return `
    <div class="cluster" style="gap:1rem;margin-bottom:1rem">
      <span class="user-avatar is-large" aria-hidden="true">${escapeHtml(getInitials(profile.full_name))}</span>
      <div>
        <h3 style="margin:0">${escapeHtml(profile.full_name)}</h3>
        <p class="text-muted" style="margin:0">${escapeHtml(profile.library_identifier)} · ${profile.user_role === 'staff' ? 'Staff' : 'Student'}</p>
        ${createStatusBadge(profile.account_status)}
      </div>
    </div>
    <dl class="detail-list">
      <dt>Email</dt><dd>${escapeHtml(profile.email)}</dd>
      <dt>Phone</dt><dd>${escapeHtml(profile.phone_number || '—')}</dd>
      ${profile.user_role === 'student' ? `
        <dt>Faculty</dt><dd>${escapeHtml(profile.faculty || '—')}</dd>
        <dt>Programme</dt><dd>${escapeHtml(profile.programme || '—')}</dd>
        <dt>Year</dt><dd>${escapeHtml(profile.year_of_study || '—')}</dd>` : ''}
      <dt>Account status</dt><dd>${escapeHtml(profile.account_status)}</dd>
      <dt>Unpaid fines</dt><dd>${unpaidFineTotal ? `<span class="status-badge is-danger">${formatCurrency(unpaidFineTotal, libraryPolicies.currency_code)}</span>` : 'None'}</dd>
      <dt>Borrowing</dt><dd>${activeBorrowings.length} of ${libraryPolicies.maximum_active_borrowings} books</dd>
    </dl>
    ${readyReservations.length ? `<div class="notice is-success" style="margin-top:1rem">${icon('bell-ring')}<p>Reserved copy waiting for pickup: ${readyReservations.map((reservation) => escapeHtml(reservation.books.title)).join(', ')}</p></div>` : ''}
    <h4 style="margin-top:1.25rem">Books on loan</h4>
    ${activeBorrowings.length ? `<ul class="item-list">${activeBorrowings.map((borrowing) => `
      <li class="item-list-row">
        <div class="item-list-content"><p class="item-list-title">${escapeHtml(borrowing.book_items.books.title)}</p>
        <p class="item-list-meta">${escapeHtml(borrowing.book_items.item_barcode)} · due ${formatDate(borrowing.due_date)}</p></div>
        ${createStatusBadge(getBorrowingDisplayStatus(borrowing))}
      </li>`).join('')}</ul>` : '<p class="text-muted">No books on loan.</p>'}
    ${showCheckoutActions ? `<div class="cluster" style="margin-top:1rem">
      <a class="button button-primary button-small" href="circulation-desk.html?student=${encodeURIComponent(profile.library_identifier)}">${icon('arrow-left-right')} Check out / return</a>
      <a class="button button-secondary button-small" href="fines-management.html?student=${encodeURIComponent(profile.library_identifier)}">${icon('wallet')} Fines</a>
    </div>` : ''}`;
}

/** Output: Display User Profile Details (in a modal) */
async function displayUserProfileDetailsModal(userId) {
  const { modalElement } = openModal({ title: 'User Profile Details', bodyHtml: renderLoadingState(), isWide: true });
  try {
    modalElement.querySelector('.modal-body').innerHTML = renderUserProfileDetailsHtml(await retrieveUserProfileAndAccountStatus(userId));
  } catch (retrieveError) {
    modalElement.querySelector('.modal-body').innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(retrieveError) });
  }
  refreshIcons();
}

/* =====================================================================
   Flowchart 1.1 Staff — Add New User
   Start → Opens User Management → Select Add New User → [loop] Enter User Name, Email, Password and Role
   → All Details Valid? (No → Display Validation Error → back to input)
   → Email Already Registered? (Yes → Display Duplicate Account Message → back to input)
   → Confirm New Account? (No → End)
   → Create User Account → Assign Staff or Student Role Permissions → Display Account Creation Confirmation → End
   ===================================================================== */
function validateNewUserDetails(newUserDetails) {
  const validationErrors = validateProfileDetails(
    { full_name: newUserDetails.full_name, library_identifier: newUserDetails.library_identifier }, { isStudentProfile: false },
  );
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(newUserDetails.email)) validationErrors.email = 'Enter a valid email address.';
  const password = newUserDetails.password || '';
  if (!(password.length >= 8 && /[A-Z]/.test(password) && /[a-z]/.test(password) && /\d/.test(password) && /[^A-Za-z0-9]/.test(password))) {
    validationErrors.password = 'Password needs 8+ characters with upper and lower case letters, a number and a symbol.';
  }
  if (!['student', 'staff'].includes(newUserDetails.user_role)) validationErrors.user_role = 'Choose Student or Staff.';
  return validationErrors;
}

async function addNewUserFlow() {
  // Step: Select Add New User → show the input form
  const { modalElement, closeModal } = openModal({
    title: 'Add New User',
    isWide: true,
    bodyHtml: `
      <div id="add-user-message" aria-live="assertive"></div>
      <form id="add-user-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field spans-full"><label class="form-label" for="new-user-name">User name (full name)</label>
          <input class="form-input" id="new-user-name" name="full_name" required autocomplete="off"><span class="form-error" data-error-for="full_name" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-email">Email</label>
          <input class="form-input" id="new-user-email" name="email" type="email" required autocomplete="off"><span class="form-error" data-error-for="email" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-password">Password</label>
          <input class="form-input" id="new-user-password" name="password" type="password" required autocomplete="new-password"><span class="form-error" data-error-for="password" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-role">Role</label>
          <select class="form-select" id="new-user-role" name="user_role" required>
            <option value="">Choose role</option><option value="student">Student</option><option value="staff">Staff</option>
          </select><span class="form-error" data-error-for="user_role" hidden></span></div>
        <div class="form-field"><label class="form-label" for="new-user-identifier">Student / Staff ID (used to sign in)</label>
          <input class="form-input" id="new-user-identifier" name="library_identifier" required autocapitalize="characters" placeholder="S2026002 or STF002">
          <span class="form-error" data-error-for="library_identifier" hidden></span></div>
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="add-user-form" id="add-user-submit-button">Continue</button>`,
    onClose: () => addUserFormWaiter.cancel(),
  });
  const addUserForm = modalElement.querySelector('#add-user-form');
  const messageElement = modalElement.querySelector('#add-user-message');
  const submitButton = modalElement.querySelector('#add-user-submit-button');
  const addUserFormWaiter = createFormSubmissionWaiter(addUserForm);
  const showMessage = (message, variant = 'is-danger') => {
    messageElement.innerHTML = message ? `<div class="notice ${variant}" style="margin-bottom:1rem">${icon('circle-alert')}<p>${escapeHtml(message)}</p></div>` : '';
    refreshIcons();
  };

  // Backward arrows to "Enter User Name, Email, Password and Role" → this while loop
  while (true) {
    // Input: Enter User Name, Email, Password and Role
    const newUserDetails = await addUserFormWaiter.nextSubmission();
    if (newUserDetails === null) return; // form closed → End
    newUserDetails.email = newUserDetails.email.toLowerCase();
    newUserDetails.library_identifier = newUserDetails.library_identifier.toUpperCase();
    showMessage('');

    // Step: Decision - All Details Valid?
    const validationErrors = validateNewUserDetails(newUserDetails);
    showFieldValidationErrors(addUserForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to input
      showMessage('Display Validation Error: please fix the highlighted fields.');
      continue;
    }

    // Step: Decision - Email Already Registered?
    const { count: existingEmailCount } = await supabaseClient.from('profiles').select('id', { count: 'exact', head: true }).eq('email', newUserDetails.email);
    if (existingEmailCount) {
      // Yes → Display Duplicate Account Message → back to input
      showMessage(`An account with ${newUserDetails.email} already exists.`);
      continue;
    }

    // Step: Decision - Confirm New Account?
    const isNewAccountConfirmed = await confirmAction({
      title: 'Confirm new account?',
      message: `Create a ${newUserDetails.user_role} account for ${newUserDetails.full_name} (${newUserDetails.library_identifier}, ${newUserDetails.email})?`,
      confirmLabel: 'Create account',
    });
    if (!isNewAccountConfirmed) {
      // No → End
      closeModal();
      showToast('No account was created.', 'information');
      return;
    }

    // Step: Create User Account → Assign Staff or Student Role Permissions (Edge Function, re-checks the decisions)
    setButtonLoading(submitButton, true, 'Creating…');
    const creationResult = await createUserAccount({
      fullName: newUserDetails.full_name, email: newUserDetails.email, password: newUserDetails.password,
      userRole: newUserDetails.user_role, libraryIdentifier: newUserDetails.library_identifier,
    });
    setButtonLoading(submitButton, false);

    if (creationResult.step === 'display_validation_error') {
      showFieldValidationErrors(addUserForm, creationResult.validation_errors || {});
      showMessage('Display Validation Error: please fix the highlighted fields.');
      continue; // back to input
    } else if (creationResult.step === 'display_duplicate_account_message') {
      showMessage(creationResult.message);
      continue; // back to input
    } else if (!creationResult.isSuccessful) {
      showMessage(creationResult.message);
      showToast(creationResult.message, 'error');
      continue;
    }

    // Output: Display Account Creation Confirmation → End
    const createdProfile = creationResult.profile;
    modalElement.querySelector('.modal-body').innerHTML = `
      <div class="notice is-success">${icon('circle-check')}<div>
        <p><strong>Account created.</strong></p>
        <p>${escapeHtml(createdProfile.full_name)} can now sign in with ID <strong>${escapeHtml(createdProfile.library_identifier)}</strong> as <strong>${escapeHtml(createdProfile.user_role)}</strong>.</p>
      </div></div>`;
    modalElement.querySelector('.modal-footer').innerHTML = '<button class="button button-primary" data-close-modal>Done</button>';
    refreshIcons();
    showToast('Account created.');
    loadUsers();
    return;
  }
}
document.getElementById('add-new-user-button').addEventListener('click', addNewUserFlow);

/* =====================================================================
   Flowchart 1.2 Staff — View User Profile
   Start → Staff Opens User Management → Select View User Profile → [loop] Enter User ID or Search Details
   → Search User Records → User Found?
       Yes → Retrieve User Profile and Account Status → Display User Profile Details → End
       No  → Display User Not Found → Search Again? (Yes → back to input | No → End)
   ===================================================================== */
const viewProfileSearchForm = document.getElementById('view-profile-search-form');
const viewProfileResultElement = document.getElementById('view-profile-result');
const viewProfileFormWaiter = createFormSubmissionWaiter(viewProfileSearchForm);

async function viewUserProfileFlow() {
  while (true) {
    // Input: Enter User ID or Search Details
    const { search_details: searchDetails } = await viewProfileFormWaiter.nextSubmission();
    const cleanedSearchDetails = cleanSearchText(searchDetails);
    viewProfileResultElement.innerHTML = renderLoadingState('Searching user records…');

    // Step: Search User Records (exact ID first, then name / email)
    let { data: matchingUsers } = await supabaseClient.from('profiles').select('id, full_name, library_identifier, user_role, account_status')
      .eq('library_identifier', cleanedSearchDetails.toUpperCase());
    if (!matchingUsers?.length && cleanedSearchDetails) {
      ({ data: matchingUsers } = await supabaseClient.from('profiles').select('id, full_name, library_identifier, user_role, account_status')
        .or(`full_name.ilike.%${cleanedSearchDetails}%,email.ilike.%${cleanedSearchDetails}%`).limit(20));
    }

    // Step: Decision - User Found?
    if (matchingUsers?.length) {
      // Yes → Retrieve User Profile and Account Status → Display User Profile Details → End
      const userProfileDetails = await retrieveUserProfileAndAccountStatus(matchingUsers[0].id);
      viewProfileResultElement.innerHTML = `
        ${matchingUsers.length > 1 ? `<div class="notice" style="margin-bottom:1rem">${icon('users-round')}<div><p>${matchingUsers.length} users match. Showing the first; choose another:</p>
          <div class="cluster" style="margin-top:0.4rem">${matchingUsers.slice(1).map((user) => `<button class="button button-ghost button-small" data-show-profile="${user.id}">${escapeHtml(user.full_name)} (${escapeHtml(user.library_identifier)})</button>`).join('')}</div></div></div>` : ''}
        <div id="view-profile-details">${renderUserProfileDetailsHtml(userProfileDetails)}</div>`;
      refreshIcons();
      return; // End
    }

    // No → Display User Not Found
    viewProfileResultElement.innerHTML = `
      <div class="empty-state">
        <div class="empty-state-icon">${icon('user-x')}</div>
        <h3>User Not Found</h3>
        <p>No account matches “${escapeHtml(searchDetails)}”.</p>
        <p><strong>Search again?</strong></p>
        <div class="cluster" style="justify-content:center">
          <button class="button button-primary button-small" data-answer="yes">Yes</button>
          <button class="button button-secondary button-small" data-answer="no">No</button>
        </div>
      </div>`;
    refreshIcons();

    // Step: Decision - Search Again?
    const searchAgainAnswer = await waitForAnswerButton(viewProfileResultElement);
    if (searchAgainAnswer === 'yes') {
      // Yes → back to "Enter User ID or Search Details"
      viewProfileSearchForm.reset();
      document.getElementById('view-profile-search-input').focus();
      viewProfileResultElement.innerHTML = renderEmptyState({ iconName: 'user-search', title: 'Search for a user', message: 'Enter a User ID, name or email.' });
      refreshIcons();
      continue;
    }
    // No → End
    viewProfileResultElement.innerHTML = renderEmptyState({ iconName: 'user-search', title: 'Search ended', message: 'Enter new search details to start again.' });
    refreshIcons();
    return;
  }
}

viewProfileResultElement.addEventListener('click', async (event) => {
  const showProfileButton = event.target.closest('[data-show-profile]');
  if (!showProfileButton) return;
  document.getElementById('view-profile-details').innerHTML = renderUserProfileDetailsHtml(await retrieveUserProfileAndAccountStatus(showProfileButton.dataset.showProfile));
  refreshIcons();
});

/* =====================================================================
   Flowchart 1.3 Staff — Edit User Profile
   Start → Staff Opens User Management → Select edit User Profile → Display profile
   → [loop] Enter new user details → All details valid? (No → Display Validation Error → back to input)
   → Yes → Update User Profile and Account Status → Display User Profile Details → End
   ===================================================================== */
async function editUserProfileFlow(userId) {
  // Step: Display profile (fresh from the database)
  const { data: user, error } = await supabaseClient.from('profiles').select('*').eq('id', userId).single();
  if (error) return showToast(getErrorMessage(error), 'error');
  const isEditingSelf = user.id === staffProfile.id;
  const isDeactivated = user.account_status === 'deactivated'; // changed only with Delete / Reactivate
  const isStudentProfile = user.user_role === 'student';
  const fieldValue = (fieldName) => escapeHtml(user[fieldName] ?? '');

  const { modalElement, closeModal } = openModal({
    title: `Edit User Profile — ${user.full_name}`,
    isWide: true,
    bodyHtml: `
      <form id="edit-user-form" class="form-grid has-two-columns" novalidate>
        <div class="form-field spans-full"><label class="form-label" for="edit-full-name">Full name</label>
          <input class="form-input" id="edit-full-name" name="full_name" value="${fieldValue('full_name')}" required><span class="form-error" data-error-for="full_name" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-identifier">Student / Staff ID</label>
          <input class="form-input" id="edit-identifier" name="library_identifier" value="${fieldValue('library_identifier')}" required><span class="form-error" data-error-for="library_identifier" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-phone">Phone</label>
          <input class="form-input" id="edit-phone" name="phone_number" value="${fieldValue('phone_number')}"><span class="form-error" data-error-for="phone_number" hidden></span></div>
        ${isStudentProfile ? `
        <div class="form-field"><label class="form-label" for="edit-faculty">Faculty</label>
          <input class="form-input" id="edit-faculty" name="faculty" value="${fieldValue('faculty')}"><span class="form-error" data-error-for="faculty" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-programme">Programme</label>
          <input class="form-input" id="edit-programme" name="programme" value="${fieldValue('programme')}"><span class="form-error" data-error-for="programme" hidden></span></div>
        <div class="form-field"><label class="form-label" for="edit-year">Year of study</label>
          <input class="form-input" id="edit-year" name="year_of_study" type="number" min="1" max="7" value="${fieldValue('year_of_study')}"><span class="form-error" data-error-for="year_of_study" hidden></span></div>` : ''}
        <div class="form-field"><label class="form-label" for="edit-role">Role</label>
          <select class="form-select" id="edit-role" name="user_role" ${isEditingSelf ? 'disabled' : ''}>
            <option value="student" ${user.user_role === 'student' ? 'selected' : ''}>Student</option>
            <option value="staff" ${user.user_role === 'staff' ? 'selected' : ''}>Staff</option>
          </select></div>
        <div class="form-field"><label class="form-label" for="edit-status">Account status</label>
          <select class="form-select" id="edit-status" name="account_status" ${isEditingSelf || isDeactivated ? 'disabled' : ''}>
            ${isDeactivated ? '<option selected>Deleted (deactivated) — use Reactivate in the user list</option>'
              : ['active', 'suspended', 'archived'].map((status) => `<option value="${status}" ${user.account_status === status ? 'selected' : ''}>${status[0].toUpperCase() + status.slice(1)}</option>`).join('')}
          </select></div>
        ${isEditingSelf ? '<p class="form-help spans-full form-field">You cannot change your own role or status.</p>' : ''}
      </form>`,
    footerHtml: `<button class="button button-secondary" data-close-modal>Cancel</button>
                 <button class="button button-primary" type="submit" form="edit-user-form" id="save-user-button">Update</button>`,
    onClose: () => editFormWaiter.cancel(),
  });
  const editUserForm = modalElement.querySelector('#edit-user-form');
  const saveButton = modalElement.querySelector('#save-user-button');
  const editFormWaiter = createFormSubmissionWaiter(editUserForm);

  while (true) {
    // Input: Enter new user details
    const newUserDetails = await editFormWaiter.nextSubmission();
    if (newUserDetails === null) return; // closed → End
    newUserDetails.library_identifier = newUserDetails.library_identifier.toUpperCase();

    // Step: Decision - All details valid?
    const validationErrors = validateProfileDetails(newUserDetails, { isStudentProfile });
    if (!validationErrors.library_identifier && newUserDetails.library_identifier !== user.library_identifier) {
      const { count: identifierCount } = await supabaseClient.from('profiles').select('id', { count: 'exact', head: true }).eq('library_identifier', newUserDetails.library_identifier);
      if (identifierCount) validationErrors.library_identifier = `ID ${newUserDetails.library_identifier} is already used.`;
    }
    showFieldValidationErrors(editUserForm, validationErrors);
    if (Object.keys(validationErrors).length) {
      // No → Display Validation Error → back to "Enter new user details"
      showToast('Display Validation Error: please fix the highlighted fields.', 'error');
      continue;
    }

    // Yes → Update User Profile and Account Status
    const profileUpdates = {
      full_name: newUserDetails.full_name, library_identifier: newUserDetails.library_identifier, phone_number: newUserDetails.phone_number || null,
    };
    if (isStudentProfile) Object.assign(profileUpdates, { faculty: newUserDetails.faculty, programme: newUserDetails.programme, year_of_study: Number(newUserDetails.year_of_study) });
    if (!isEditingSelf) profileUpdates.user_role = newUserDetails.user_role;
    if (!isEditingSelf && !isDeactivated) profileUpdates.account_status = newUserDetails.account_status;

    setButtonLoading(saveButton, true, 'Updating…');
    const { error: updateError } = await supabaseClient.from('profiles').update(profileUpdates).eq('id', user.id);
    setButtonLoading(saveButton, false);
    if (updateError) { showToast(getErrorMessage(updateError), 'error'); continue; }

    // Output: Display User Profile Details → End
    closeModal();
    showToast('User profile updated.');
    loadUsers();
    displayUserProfileDetailsModal(user.id);
    return;
  }
}

/* =====================================================================
   Flowchart 1.4 Staff — Delete Account (SOFT delete: deactivated, every record kept, can be reactivated)
   Start → Staff Opens User Management → Select delete account → Retrieve prefer delete User Profile
   → Confirm deletion?  No → Display Account Deletion Error → back to "Select delete account"
   → Yes → Is the staff authorized to delete this specific role?  No → Display "Permission Denied" → back to "Select delete account"
   → Yes → [added on request] unreturned books / unpaid fines? → "Cannot delete"
   → Account deleted → Display "Account Deleted" → End
   "Back to Select delete account" = the user list stays open so staff can choose again.
   ===================================================================== */
const ROLES_STAFF_MAY_DELETE = ['student']; // decision rule agreed for the diamond "authorized to delete this specific role?"

async function deleteAccountFlow(userId) {
  // Step: Retrieve prefer delete User Profile
  const { data: userToDelete, error } = await supabaseClient.from('profiles').select('id, full_name, library_identifier, user_role').eq('id', userId).single();
  if (error) return showToast(getErrorMessage(error), 'error');

  // Step: Decision - Confirm deletion?
  const isDeletionConfirmed = await confirmAction({
    title: 'Confirm deletion?',
    message: `Delete the account of ${userToDelete.full_name} (${userToDelete.library_identifier})? They can no longer sign in. Their history is kept, `
      + 'and the account can be reactivated later. Pending reservations, future room bookings and upcoming event registrations are cancelled.',
    confirmLabel: 'Delete account', isDanger: true,
  });
  if (!isDeletionConfirmed) {
    // No → Display Account Deletion Error → back to Select delete account
    return showToast('Account deletion cancelled — the account was not deleted.', 'warning');
  }

  // Step: Decision - Is the staff authorized to delete this specific role?
  const isStaffAuthorized = userToDelete.id !== staffProfile.id && ROLES_STAFF_MAY_DELETE.includes(userToDelete.user_role);
  if (!isStaffAuthorized) {
    // No → Display "Permission Denied" → back to Select delete account
    return showToast('Permission Denied: staff can only delete student accounts (not staff accounts or their own).', 'error');
  }

  // Added check (agreed): unreturned books or unpaid fines → "Cannot delete"
  const blockingItems = await checkUnreturnedBooksOrUnpaidFines(userToDelete.id).catch((checkError) => { showToast(getErrorMessage(checkError), 'error'); return null; });
  if (!blockingItems) return;
  if (blockingItems.has_unreturned_books_or_unpaid_fines) {
    return showToast(`Cannot delete: ${blockingItems.unreturned_book_count} unreturned book(s) and ${blockingItems.unpaid_fine_count} unpaid fine(s).`, 'error');
  }

  // Yes → Account deleted (the database re-checks permission and the books/fines rule, then deactivates the account)
  const deletionResult = await deleteUserAccount(userToDelete.id);
  if (deletionResult.step === 'display_permission_denied') return showToast('Permission Denied', 'error');
  if (deletionResult.step === 'display_cannot_delete') return showToast('Cannot delete: the student still has books or unpaid fines.', 'error');
  if (!deletionResult.isSuccessful) return showToast(deletionResult.message, 'error');

  // Output: Display "Account Deleted" → End
  showToast(`Account Deleted: ${userToDelete.full_name} (${userToDelete.library_identifier}).`);
  loadUsers();
}

/** Reactivate a deleted (deactivated) student account. Its borrowings, fines, bookings and events are all still there. */
async function reactivateAccountFlow(userId) {
  const userToReactivate = loadedUsers.find((user) => user.id === userId);
  const isConfirmed = await confirmAction({
    title: 'Reactivate account?',
    message: `${userToReactivate.full_name} (${userToReactivate.library_identifier}) will be able to sign in again and will see all of their earlier history.`,
    confirmLabel: 'Reactivate',
  });
  if (!isConfirmed) return;
  try {
    await reactivateUserAccount(userId);
    showToast(`Account reactivated: ${userToReactivate.full_name} (${userToReactivate.library_identifier}).`);
    loadUsers();
  } catch (reactivateError) {
    showToast(getErrorMessage(reactivateError), 'error');
  }
}

/* =====================================================================
   Flowchart 1.5 (Student chart) — staff side of "Staff Scans QR Code?"
   Yes → Retrieve Linked User Account → Display Account Details for Checkout → End
   ===================================================================== */
const scannedUserPanel = document.getElementById('scanned-user-panel');

async function handleStaffScansQrCode(scannedText) {
  scannedUserPanel.innerHTML = renderLoadingState('Retrieving linked user account…');
  // Step: Retrieve Linked User Account
  const linkedProfile = await retrieveLinkedUserAccount(scannedText).catch(() => null);
  if (!linkedProfile) {
    scannedUserPanel.innerHTML = renderEmptyState({ iconName: 'user-x', title: 'No account linked to this card', message: 'Ask the student to open their Digital Library Card again, or type their ID.' });
    return refreshIcons();
  }
  // Output: Display Account Details for Checkout
  scannedUserPanel.innerHTML = renderUserProfileDetailsHtml(await retrieveUserProfileAndAccountStatus(linkedProfile.id));
  refreshIcons();
  if (navigator.vibrate) navigator.vibrate(80);
}

async function stopCamera() {
  if (stopCameraScanner) await stopCameraScanner();
  stopCameraScanner = null;
  document.getElementById('start-camera-button').hidden = false;
  document.getElementById('stop-camera-button').hidden = true;
}

document.getElementById('start-camera-button').addEventListener('click', async (event) => {
  const startButton = event.currentTarget;
  setButtonLoading(startButton, true, 'Starting…');
  try {
    stopCameraScanner = await startQrScanner('qr-scanner-area', handleStaffScansQrCode);
    startButton.hidden = true;
    document.getElementById('stop-camera-button').hidden = false;
  } catch (cameraError) {
    showToast(cameraError?.message || 'Could not start the camera. Allow camera access or type the ID instead.', 'error');
  } finally {
    setButtonLoading(startButton, false);
  }
});
document.getElementById('stop-camera-button').addEventListener('click', stopCamera);
document.getElementById('manual-lookup-form').addEventListener('submit', (event) => {
  event.preventDefault();
  const typedIdentifier = document.getElementById('manual-identifier-input').value.trim();
  if (typedIdentifier) handleStaffScansQrCode(typedIdentifier);
});

/* ================= Start ================= */
document.getElementById('role-filter-select').addEventListener('change', loadUsers);
document.getElementById('status-filter-select').addEventListener('change', loadUsers);
loadUsers();

// Flowchart 1.2 can run any number of times: each run ends, then waits for the next search
(async function keepViewUserProfileAvailable() {
  while (true) await viewUserProfileFlow();
})();

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'users', tableNames: ['profiles'], onChange: loadUsers });

// History tab (Module 1): every user's account activity and staff clock-in times
startHistoryTab({ loadHistoryItems: loadAllUsersHistory, realtimeTables: ['account_activity', 'staff_attendance'], showPerson: true });

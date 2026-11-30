/**
 * Login page — ONLY Student/Staff ID + masked password.
 * The account's role (from public.profiles) decides which dashboard opens.
 * A deleted (deactivated) account may sign in only to choose "Reactivate my account".
 */
import {
  attachPasswordVisibilityToggle, DASHBOARD_PATH_BY_ROLE, EmailNotConfirmedError, getCurrentUserProfile,
  reactivateMyAccount, resendVerificationEmail, signInWithLibraryIdentifier,
} from '../../core/authentication-service.js';
import { supabaseClient } from '../../../config/supabase-config.js';
import { formatDate, getErrorMessage, refreshIcons, setButtonLoading, showToast } from '../../core/user-interface-helpers.js';

const loginForm = document.getElementById('login-form');
const libraryIdentifierInput = document.getElementById('library-identifier-input');
const passwordInput = document.getElementById('password-input');
const loginNotice = document.getElementById('login-notice');
const submitButton = document.getElementById('login-submit-button');
const resendVerificationButton = document.getElementById('resend-verification-button');
const urlParameters = new URLSearchParams(window.location.search);
let unverifiedAccountEmail = null;

attachPasswordVisibilityToggle(passwordInput, document.getElementById('password-toggle-button'));

// Shared library computers: when the page comes back from the browser's Back button, empty the fields
window.addEventListener('pageshow', (event) => {
  if (!event.persisted) return; // a normal page load already starts empty
  libraryIdentifierInput.value = '';
  passwordInput.value = '';
});
refreshIcons();

function showNotice(message, variant = 'is-danger') {
  loginNotice.className = `notice ${variant}`;
  loginNotice.textContent = message;
  loginNotice.hidden = false;
}

function showFieldError(inputElement, errorElementId, message) {
  const errorElement = document.getElementById(errorElementId);
  errorElement.textContent = message;
  errorElement.hidden = !message;
  inputElement.setAttribute('aria-invalid', String(Boolean(message)));
}

// Messages passed in the URL from other pages
if (urlParameters.get('registered')) showNotice('Account created! Check your university email and click the verification link, then sign in.', 'is-success');
if (urlParameters.get('verified')) showNotice('Email verified. You can now sign in with your Student ID.', 'is-success');
if (urlParameters.get('password_updated')) showNotice('Password updated. Please sign in with your new password.', 'is-success');
if (urlParameters.get('account_status') === 'deactivated') showNotice('This account was deleted. Sign in to reactivate it.', 'is-warning');
else if (urlParameters.get('account_status')) showNotice(`This account is ${urlParameters.get('account_status')}. Please contact the library counter.`);

/** Deleted (deactivated) account: offer to reactivate it. Everything else waits until the user chooses. */
const reactivatePanel = document.getElementById('reactivate-panel');
function showReactivatePanel(userProfile) {
  document.getElementById('deactivated-date').textContent = formatDate(userProfile.deactivated_at) || 'an earlier date';
  reactivatePanel.hidden = false;
  loginForm.hidden = true;
  loginNotice.hidden = true;
  refreshIcons();
}
document.getElementById('reactivate-account-button').addEventListener('click', async (event) => {
  setButtonLoading(event.currentTarget, true, 'Reactivating…');
  try {
    await reactivateMyAccount();
    const userProfile = await getCurrentUserProfile();
    showToast('Welcome back! Your account and its history are active again.');
    window.location.href = DASHBOARD_PATH_BY_ROLE[userProfile.user_role];
  } catch (reactivateError) {
    showToast(getErrorMessage(reactivateError), 'error');
    setButtonLoading(event.currentTarget, false);
  }
});
document.getElementById('keep-deleted-button').addEventListener('click', async () => {
  await supabaseClient.auth.signOut();
  reactivatePanel.hidden = true;
  loginForm.hidden = false;
  passwordInput.value = '';
  showNotice('You are signed out. The account stays deleted.', 'is-success');
});

// Already signed in (e.g. just came back from the verification link)? Go straight to the dashboard.
const existingProfile = await getCurrentUserProfile().catch(() => null);
if (existingProfile?.account_status === 'active') window.location.replace(DASHBOARD_PATH_BY_ROLE[existingProfile.user_role]);
if (existingProfile?.account_status === 'deactivated') showReactivatePanel(existingProfile);

loginForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  loginNotice.hidden = true;
  resendVerificationButton.hidden = true;

  const libraryIdentifier = libraryIdentifierInput.value.trim().toUpperCase();
  const password = passwordInput.value;
  showFieldError(libraryIdentifierInput, 'library-identifier-error', libraryIdentifier ? '' : 'Please enter your Student ID or Staff ID.');
  showFieldError(passwordInput, 'password-error', password ? '' : 'Please enter your password.');
  if (!libraryIdentifier || !password) return;

  setButtonLoading(submitButton, true, 'Signing in…');
  try {
    const userProfile = await signInWithLibraryIdentifier({ libraryIdentifier, password });
    if (userProfile.account_status === 'deactivated') {
      setButtonLoading(submitButton, false);
      showReactivatePanel(userProfile);
      return;
    }
    // Return to the page the user originally wanted, if it was inside /pages/ and fits their role
    const returnPath = urlParameters.get('return_to');
    const otherRoleFolder = userProfile.user_role === 'staff' ? '/pages/student/' : '/pages/staff/';
    const canReturn = returnPath && returnPath.startsWith('/') && !returnPath.startsWith('//') && returnPath.includes('/pages/')
      && !returnPath.includes(otherRoleFolder) && !returnPath.includes('/pages/authentication/');
    window.location.href = canReturn ? returnPath : DASHBOARD_PATH_BY_ROLE[userProfile.user_role];
  } catch (signInError) {
    showNotice(getErrorMessage(signInError), signInError instanceof EmailNotConfirmedError ? 'is-warning' : 'is-danger');
    if (signInError instanceof EmailNotConfirmedError) {
      unverifiedAccountEmail = signInError.accountEmail;
      resendVerificationButton.hidden = false;
    }
    setButtonLoading(submitButton, false);
  }
});

resendVerificationButton.addEventListener('click', async () => {
  if (!unverifiedAccountEmail) return;
  setButtonLoading(resendVerificationButton, true, 'Sending…');
  try {
    await resendVerificationEmail(unverifiedAccountEmail);
    showToast('Verification email sent. Check your inbox (and spam folder).');
  } catch (resendError) {
    showToast(getErrorMessage(resendError), 'error');
  } finally {
    setButtonLoading(resendVerificationButton, false);
  }
});

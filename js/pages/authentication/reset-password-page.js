/**
 * Reset password — opened from the email link. Supabase signs the user in with a
 * temporary "recovery" session (detectSessionInUrl), then we update the password.
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import {
  attachPasswordStrengthChecklist, attachPasswordVisibilityToggle, isStrongPassword, updateCurrentUserPassword,
} from '../../core/authentication-service.js';
import { getErrorMessage, refreshIcons, setButtonLoading } from '../../core/user-interface-helpers.js';

const resetPasswordForm = document.getElementById('reset-password-form');
const resetPasswordNotice = document.getElementById('reset-password-notice');
const newPasswordInput = document.getElementById('new-password-input');
const submitButton = document.getElementById('reset-password-submit-button');

attachPasswordVisibilityToggle(newPasswordInput, document.getElementById('password-toggle-button'));
attachPasswordStrengthChecklist(newPasswordInput, document.getElementById('new-password-rules'));
refreshIcons();

function showNotice(message, variant) {
  resetPasswordNotice.className = `notice ${variant}`;
  resetPasswordNotice.textContent = message;
  resetPasswordNotice.hidden = false;
}

// Show the form once Supabase has a session from the recovery link
async function showFormWhenRecoverySessionIsReady() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (session) { resetPasswordForm.hidden = false; return; }
  supabaseClient.auth.onAuthStateChange((authEvent, newSession) => {
    if (newSession && (authEvent === 'PASSWORD_RECOVERY' || authEvent === 'SIGNED_IN')) {
      resetPasswordForm.hidden = false;
      resetPasswordNotice.hidden = true;
    }
  });
  setTimeout(() => {
    if (resetPasswordForm.hidden) showNotice('This reset link is invalid or has expired. Please request a new one from "Forgot password".', 'is-danger');
  }, 2500);
}
showFormWhenRecoverySessionIsReady();

resetPasswordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const newPassword = newPasswordInput.value;
  if (!isStrongPassword(newPassword)) return showNotice('Your new password does not meet all the requirements.', 'is-danger');
  if (newPassword !== document.getElementById('confirm-new-password-input').value) return showNotice('Passwords do not match.', 'is-danger');

  setButtonLoading(submitButton, true, 'Updating…');
  try {
    await updateCurrentUserPassword(newPassword);
    await supabaseClient.auth.signOut();
    window.location.href = 'login.html?password_updated=1';
  } catch (updateError) {
    showNotice(getErrorMessage(updateError), 'is-danger');
    setButtonLoading(submitButton, false);
  }
});

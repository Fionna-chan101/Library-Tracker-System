/**
 * Forgot password — sends a Supabase reset email.
 */
import { sendPasswordResetEmail } from '../../core/authentication-service.js';
import { getErrorMessage, refreshIcons, setButtonLoading } from '../../core/user-interface-helpers.js';

const forgotPasswordForm = document.getElementById('forgot-password-form');
const forgotPasswordNotice = document.getElementById('forgot-password-notice');
const submitButton = document.getElementById('forgot-password-submit-button');
refreshIcons();

forgotPasswordForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  const emailOrIdentifier = document.getElementById('email-or-identifier-input').value.trim();
  if (!emailOrIdentifier) return;

  setButtonLoading(submitButton, true, 'Sending…');
  try {
    await sendPasswordResetEmail({ emailOrIdentifier });
    forgotPasswordNotice.className = 'notice is-success';
    forgotPasswordNotice.textContent = 'If an account matches, a reset link is on its way. Check your inbox and spam folder, and open the link on this computer within 1 hour.';
    forgotPasswordForm.hidden = true;
  } catch (resetError) {
    forgotPasswordNotice.className = 'notice is-danger';
    forgotPasswordNotice.textContent = getErrorMessage(resetError);
    setButtonLoading(submitButton, false);
  }
  forgotPasswordNotice.hidden = false;
});

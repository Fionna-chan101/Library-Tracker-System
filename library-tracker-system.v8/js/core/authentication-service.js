/**
 * Authentication & Role-Based Access Control (RBAC).
 * Login uses ONLY Student/Staff ID + password: the database function get_login_email
 * returns the email for that ID, then we sign in with Supabase Auth (email + password).
 */
import { supabaseClient } from '../../config/supabase-config.js';

export const USER_ROLES = { student: 'student', staff: 'staff' };

/** Where each role lands after signing in. Paths are relative to /pages/<folder>/ pages. */
export const DASHBOARD_PATH_BY_ROLE = {
  student: '../student/dashboard.html',
  staff: '../staff/dashboard.html',
};
export const LOGIN_PAGE_PATH = '../authentication/login.html';
/** The public University Library Portal — only for signed-out visitors. */
const PUBLIC_PORTAL_PATH = '../../index.html';

/* ---------------- Password & input validation ---------------- */

export const PASSWORD_RULES = [
  { ruleKey: 'length', description: 'At least 8 characters', test: (password) => password.length >= 8 },
  { ruleKey: 'uppercase', description: 'One uppercase letter (A–Z)', test: (password) => /[A-Z]/.test(password) },
  { ruleKey: 'lowercase', description: 'One lowercase letter (a–z)', test: (password) => /[a-z]/.test(password) },
  { ruleKey: 'number', description: 'One number (0–9)', test: (password) => /\d/.test(password) },
  { ruleKey: 'symbol', description: 'One symbol (e.g. ! @ # $)', test: (password) => /[^A-Za-z0-9]/.test(password) },
];

export function isStrongPassword(password) {
  return PASSWORD_RULES.every((passwordRule) => passwordRule.test(password));
}

export function isValidEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

/** Phone: 9–15 digits; spaces, dashes and a leading + are allowed (e.g. 012-345 6789) */
export function isValidPhoneNumber(phoneNumber) {
  const digitsOnly = String(phoneNumber).replace(/[\s-]/g, '');
  return /^\+?\d{9,15}$/.test(digitsOnly);
}

/** Student IDs: a letter followed by 6–10 digits, e.g. S2026001 */
export function isValidStudentIdentifier(libraryIdentifier) {
  return /^[A-Z][0-9]{6,10}$/.test(String(libraryIdentifier).toUpperCase());
}

/** History tab of My Profile: record a sign-in or a password change (other events are recorded by the database). */
export async function recordMyActivity(activityType) {
  const { error } = await supabaseClient.rpc('record_my_activity', { p_activity_type: activityType });
  if (error) console.warn('Could not save account history', error.message);
}

/** Live checklist under a password field (ticks rules as the user types). */
export function attachPasswordStrengthChecklist(passwordInput, checklistElement) {
  checklistElement.innerHTML = PASSWORD_RULES
    .map((passwordRule) => `<li data-rule-key="${passwordRule.ruleKey}">${passwordRule.description}</li>`).join('');
  passwordInput.addEventListener('input', () => {
    PASSWORD_RULES.forEach((passwordRule) => {
      checklistElement.querySelector(`[data-rule-key="${passwordRule.ruleKey}"]`)
        .classList.toggle('is-met', passwordRule.test(passwordInput.value));
    });
  });
}

/** Show / hide password button (masked by default). */
export function attachPasswordVisibilityToggle(passwordInput, toggleButton) {
  toggleButton.addEventListener('click', () => {
    const isCurrentlyHidden = passwordInput.type === 'password';
    passwordInput.type = isCurrentlyHidden ? 'text' : 'password';
    toggleButton.setAttribute('aria-label', isCurrentlyHidden ? 'Hide password' : 'Show password');
    toggleButton.setAttribute('aria-pressed', String(isCurrentlyHidden));
    toggleButton.innerHTML = `<i data-lucide="${isCurrentlyHidden ? 'eye-off' : 'eye'}"></i>`;
    window.lucide?.createIcons();
  });
}

/* ---------------- Sign in / sign up / sign out ---------------- */

/** Custom error so the login page can offer "Resend verification email". */
export class EmailNotConfirmedError extends Error {
  constructor(accountEmail) {
    super('Please verify your email first. Open the link or use the code we emailed you, then sign in.');
    this.accountEmail = accountEmail;
  }
}

/**
 * Sign in with ONLY a Student/Staff ID + password.
 * Supabase Auth needs an email, so the SECURITY DEFINER function get_login_email
 * returns the email for that ID (it can read public.profiles even though RLS hides it from signed-out visitors).
 * The user's role is then read from their profile.
 */
export async function signInWithLibraryIdentifier({ libraryIdentifier, password }) {
  // 1. Look up the email that belongs to this ID (null when there is no active account)
  const { data: accountEmail, error: lookupError } = await supabaseClient.rpc('get_login_email', {
    p_library_identifier: libraryIdentifier,
  });
  if (lookupError) throw lookupError;
  if (!accountEmail) throw new Error("We couldn't find an active account with that ID. Check your Student/Staff ID.");

  // 2. Sign in with Supabase Auth (email + password)
  const { error: signInError } = await supabaseClient.auth.signInWithPassword({ email: accountEmail, password });
  if (signInError) {
    if (/Email not confirmed/i.test(signInError.message)) throw new EmailNotConfirmedError(accountEmail);
    if (/Invalid login credentials/i.test(signInError.message)) throw new Error('Incorrect password. Please try again.');
    throw signInError;
  }

  // 3. Load the profile; its user_role decides which dashboard to open
  const userProfile = await getCurrentUserProfile();
  if (!userProfile) {
    await supabaseClient.auth.signOut();
    throw new Error('Your library profile could not be found. Please contact the library counter.');
  }
  // A deleted (deactivated) account stays signed in only so the login page can offer "Reactivate my account"
  if (userProfile.account_status === 'active') await recordMyActivity('signed_in');
  return userProfile;
}

/**
 * Finish registration with the code Supabase emailed (the "Confirm signup" email template shows {{ .Token }}).
 * A correct code verifies the email and signs the student in.
 */
export async function verifyEmailCode({ email, code }) {
  const { error } = await supabaseClient.auth.verifyOtp({ email: email.toLowerCase(), token: code, type: 'email' });
  if (error) {
    if (/expired|invalid/i.test(error.message)) throw new Error('This code is wrong or has expired. Check the newest email, or ask for a new code.');
    throw error;
  }
  const userProfile = await getCurrentUserProfile();
  if (!userProfile) throw new Error('Your library profile could not be found. Please contact the library counter.');
  await recordMyActivity('signed_in');
  return userProfile;
}

/** Soft delete is undone here: the signed-in owner of a deactivated account turns it back on. */
export async function reactivateMyAccount() {
  const { error } = await supabaseClient.rpc('reactivate_account', {});
  if (error) throw error;
  await recordMyActivity('signed_in');
}

/** Send the sign-up verification email again (uses your custom SMTP if configured). */
export async function resendVerificationEmail(accountEmail) {
  const loginPageUrl = new URL('../authentication/login.html', window.location.href).href;
  const { error } = await supabaseClient.auth.resend({ type: 'signup', email: accountEmail, options: { emailRedirectTo: loginPageUrl } });
  if (error) throw error;
}

/** Flowchart 1.1 Student, part of "Registration Details Valid?": is this Student ID still free? */
export async function isLibraryIdentifierAvailable(libraryIdentifier) {
  const { data, error } = await supabaseClient.rpc('is_library_identifier_available', { p_library_identifier: libraryIdentifier.toUpperCase() });
  if (error) throw error;
  return data;
}

/** Flowchart 1.1 Student decision: "Email Already Registered?" */
export async function isEmailAlreadyRegistered(email) {
  const { data: isEmailAvailable, error } = await supabaseClient.rpc('is_email_available', { p_email: email.toLowerCase() });
  if (error) throw error;
  return !isEmailAvailable;
}

/**
 * Flowchart 1.1 Student: "Create User Account" → "Assign Student Role Permissions".
 * supabase.auth.signUp stores the details as user metadata; the trigger on_auth_user_created copies them
 * into public.profiles with the role "student" (staff accounts are made by an administrator in Supabase).
 * With "Confirm email" ON, Supabase emails a code (and a link); the user types the code on the register page.
 * Returns { isEmailAlreadyRegistered } when Supabase reports the email is taken, otherwise { needsEmailConfirmation }.
 */
export async function createUserAccount(registrationDetails) {
  const loginPageUrl = new URL('../authentication/login.html?verified=1', window.location.href).href;
  const { data, error } = await supabaseClient.auth.signUp({
    email: registrationDetails.email.toLowerCase(),
    password: registrationDetails.password,
    options: {
      emailRedirectTo: loginPageUrl, // where the verification link sends the student
      data: {
        library_identifier: registrationDetails.libraryIdentifier.toUpperCase(),
        full_name: registrationDetails.fullName,
        phone_number: registrationDetails.phoneNumber,
        faculty: registrationDetails.faculty,
        programme: registrationDetails.programme,
        year_of_study: registrationDetails.yearOfStudy,
      },
    },
  });
  if (error) {
    if (error.status === 429 || /rate limit/i.test(error.message)) {
      throw new Error('The verification email could not be sent because the hourly email limit was reached, so the account was not created. '
        + 'Please try again later. (Admin: connect a custom SMTP provider — see README section 3.)');
    }
    if (/already registered/i.test(error.message)) return { isEmailAlreadyRegistered: true };
    if (/database error saving new user/i.test(error.message)) {
      throw new Error('The account could not be created. Check that the Student ID is not already used.');
    }
    if (/sending confirmation email|smtp/i.test(error.message)) {
      throw new Error('The verification email could not be sent. Please try again later. (Admin: check the SMTP settings in Supabase.)');
    }
    throw error;
  }
  // Supabase returns a user with no identities when the email is already registered
  if (data.user && data.user.identities?.length === 0) return { isEmailAlreadyRegistered: true };
  return { isEmailAlreadyRegistered: false, needsEmailConfirmation: !data.session };
}

/** Send a password-reset email. Accepts an email address or a Student/Staff ID. */
export async function sendPasswordResetEmail({ emailOrIdentifier }) {
  let accountEmail = emailOrIdentifier;
  if (!isValidEmail(emailOrIdentifier)) {
    const { data, error } = await supabaseClient.rpc('get_login_email', { p_library_identifier: emailOrIdentifier });
    if (error) throw error;
    accountEmail = data;
  }
  // For privacy we report success even when no account matches
  if (!accountEmail) return;
  const resetPageUrl = new URL('../authentication/reset-password.html', window.location.href).href;
  const { error } = await supabaseClient.auth.resetPasswordForEmail(accountEmail, { redirectTo: resetPageUrl });
  if (error) throw error;
}

export async function updateCurrentUserPassword(newPassword) {
  const { error } = await supabaseClient.auth.updateUser({ password: newPassword });
  if (error) throw error;
  await recordMyActivity('password_changed');
}

/** Sign out, then go back to the public portal. */
export async function signOutCurrentUser() {
  await supabaseClient.auth.signOut();
  window.location.replace(new URL(PUBLIC_PORTAL_PATH, window.location.href).href);
}

/* ---------------- Current user & RBAC ---------------- */

/** Returns the signed-in user's profile (with student details), or null when signed out. */
export async function getCurrentUserProfile() {
  const { data: { session } } = await supabaseClient.auth.getSession();
  if (!session) return null;

  const { data: userProfile, error } = await supabaseClient
    .from('profiles')
    .select('*')
    .eq('id', session.user.id)
    .single();
  if (error) throw error;
  return userProfile;
}

/**
 * RBAC guard — call at the top of every protected page.
 * Signed out → the public portal, which asks the visitor to log in. Wrong role → the user's own dashboard.
 * NOTE: this only protects the UI. The real protection is RLS in the database.
 */
export async function requireAuthenticatedRole(allowedRoles = [USER_ROLES.student, USER_ROLES.staff], { allowInactiveAccount = false } = {}) {
  let userProfile = null;
  try {
    userProfile = await getCurrentUserProfile();
  } catch (profileError) {
    console.error('Could not load profile', profileError);
  }

  if (!userProfile) {
    const returnPath = encodeURIComponent(window.location.pathname + window.location.search);
    window.location.replace(new URL(`${PUBLIC_PORTAL_PATH}?login_required=1&return_to=${returnPath}`, window.location.href).href);
    return new Promise(() => {}); // stop the page script while redirecting
  }

  // Flowchart 1.2 Student shows a warning banner for inactive accounts on the profile page, so that page opts in.
  // A deleted (deactivated) account can't open any page: the login page offers "Reactivate my account" instead.
  if (userProfile.account_status !== 'active' && (!allowInactiveAccount || userProfile.account_status === 'deactivated')) {
    await supabaseClient.auth.signOut();
    window.location.replace(new URL(`${LOGIN_PAGE_PATH}?account_status=${userProfile.account_status}`, window.location.href).href);
    return new Promise(() => {});
  }

  if (!allowedRoles.includes(userProfile.user_role)) {
    window.location.replace(new URL(DASHBOARD_PATH_BY_ROLE[userProfile.user_role], window.location.href).href);
    return new Promise(() => {});
  }
  return userProfile;
}

export function isStaffProfile(userProfile) {
  return userProfile?.user_role === USER_ROLES.staff;
}

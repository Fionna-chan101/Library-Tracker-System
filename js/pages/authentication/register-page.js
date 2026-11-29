/**
 * Module 1 — Student registration (flowchart 1.1 Student).
 *
 * Start → Display User Registration Form
 * → [loop] Enter Name, Email, Password and Account Details
 * → Decision: Registration Details Valid?  No → Display Validation Error → back to input
 * → Decision: Email Already Registered?    Yes → Display Existing Account Message → back to input
 * → No → Create User Account → Assign Student or Staff Role Permissions → Display Registration Confirmation → End
 */
import {
  attachPasswordStrengthChecklist, attachPasswordVisibilityToggle, createStudentUserAccount, isEmailAlreadyRegistered,
  isLibraryIdentifierAvailable, isStrongPassword, isValidEmail, isValidPhoneNumber, isValidStudentIdentifier,
} from '../../core/authentication-service.js';
import { createFormSubmissionWaiter, escapeHtml, getErrorMessage, refreshIcons, setButtonLoading, showToast } from '../../core/user-interface-helpers.js';

const registerForm = document.getElementById('register-form');
const passwordInput = document.getElementById('password-input');
const registerNotice = document.getElementById('register-notice');
const submitButton = document.getElementById('register-submit-button');

// Start → Display User Registration Form
attachPasswordVisibilityToggle(passwordInput, document.getElementById('password-toggle-button'));
attachPasswordStrengthChecklist(passwordInput, document.getElementById('password-rules-list'));
refreshIcons();

function setFieldError(fieldName, message) {
  const errorElement = registerForm.querySelector(`[data-error-for="${fieldName}"]`);
  const inputElement = registerForm.querySelector(`[name="${fieldName}"]`);
  if (errorElement) { errorElement.textContent = message; errorElement.hidden = !message; }
  inputElement?.setAttribute('aria-invalid', String(Boolean(message)));
}

function showRegisterNotice(messageHtml, variant) {
  registerNotice.className = `notice ${variant}`;
  registerNotice.innerHTML = messageHtml;
  registerNotice.hidden = false;
  registerNotice.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** Decision: Registration Details Valid? — returns an object of field → message (empty when valid) */
async function validateRegistrationDetails(formValues) {
  const fieldErrors = {
    full_name: formValues.full_name.length >= 3 ? '' : 'Please enter your full name.',
    library_identifier: isValidStudentIdentifier(formValues.library_identifier) ? '' : 'Use a letter followed by 6–10 digits, e.g. S2026001.',
    phone_number: isValidPhoneNumber(formValues.phone_number) ? '' : 'Enter a valid phone number, e.g. 012-345 6789.',
    email: isValidEmail(formValues.email) ? '' : 'Please enter a valid university email address.',
    faculty: formValues.faculty ? '' : 'Please select your faculty.',
    year_of_study: formValues.year_of_study ? '' : 'Please select your year of study.',
    programme: formValues.programme.length >= 3 ? '' : 'Please enter your programme.',
    password: isStrongPassword(formValues.password) ? '' : 'Your password does not meet all the requirements.',
    confirm_password: formValues.confirm_password && formValues.password === formValues.confirm_password ? '' : 'Passwords do not match.',
    accepted_library_policy: formValues.accepted_library_policy ? '' : 'You must agree to follow the library policy to register.',
  };
  // Student ID must be unique
  if (!fieldErrors.library_identifier && !(await isLibraryIdentifierAvailable(formValues.library_identifier))) {
    fieldErrors.library_identifier = `Student ID ${formValues.library_identifier.toUpperCase()} is already registered.`;
  }
  return Object.fromEntries(Object.entries(fieldErrors).filter(([, message]) => message));
}

async function studentRegistrationFlow() {
  const registrationFormWaiter = createFormSubmissionWaiter(registerForm);

  // Backward arrows to "Enter Name, Email, Password and Account Details" → this while loop
  while (true) {
    // Input: Enter Name, Email, Password and Account Details
    const registrationDetails = await registrationFormWaiter.nextSubmission();
    registerNotice.hidden = true;
    setButtonLoading(submitButton, true, 'Checking…');

    try {
      // Step: Decision - Registration Details Valid?
      const validationErrors = await validateRegistrationDetails(registrationDetails);
      ['full_name', 'library_identifier', 'phone_number', 'email', 'faculty', 'year_of_study', 'programme', 'password', 'confirm_password', 'accepted_library_policy']
        .forEach((fieldName) => setFieldError(fieldName, validationErrors[fieldName] || ''));
      if (Object.keys(validationErrors).length) {
        // No → Display Validation Error → back to input
        showToast('Please fix the highlighted fields.', 'error');
        registerForm.querySelector(`[name="${Object.keys(validationErrors)[0]}"]`)?.focus();
        continue;
      }

      // Step: Decision - Email Already Registered?
      if (await isEmailAlreadyRegistered(registrationDetails.email)) {
        // Yes → Display Existing Account Message → back to input
        showRegisterNotice(`<p><strong>An account with ${escapeHtml(registrationDetails.email)} already exists.</strong> <a href="login.html">Sign in</a> or use “Forgot password?”.</p>`, 'is-warning');
        continue;
      }

      // No → Create User Account → Assign Student or Staff Role Permissions (trigger assigns "student")
      setButtonLoading(submitButton, true, 'Creating account…');
      const creationResult = await createStudentUserAccount({
        fullName: registrationDetails.full_name,
        libraryIdentifier: registrationDetails.library_identifier,
        phoneNumber: registrationDetails.phone_number,
        email: registrationDetails.email,
        faculty: registrationDetails.faculty,
        yearOfStudy: registrationDetails.year_of_study,
        programme: registrationDetails.programme,
        password: registrationDetails.password,
      });
      if (creationResult.isEmailAlreadyRegistered) {
        showRegisterNotice(`<p><strong>An account with ${escapeHtml(registrationDetails.email)} already exists.</strong> <a href="login.html">Sign in</a> instead.</p>`, 'is-warning');
        continue; // back to input
      }

      // Output: Display Registration Confirmation → End
      registerForm.hidden = true;
      if (creationResult.needsEmailConfirmation) {
        showRegisterNotice(`<p><strong>Registration successful — please verify your email.</strong> We sent a link to <strong>${escapeHtml(registrationDetails.email)}</strong>. Click it, then sign in with your Student ID. (Check your spam folder too.)</p>`, 'is-success');
        showToast('Account saved. Check your email to verify it.');
      } else {
        showToast('Registration successful.');
        window.location.href = '../student/dashboard.html';
      }
      return;
    } catch (registrationError) {
      showRegisterNotice(`<p>${escapeHtml(getErrorMessage(registrationError))}</p>`, 'is-danger');
      showToast('Registration failed — see the message at the top.', 'error');
    } finally {
      setButtonLoading(submitButton, false);
    }
  }
}

studentRegistrationFlow();

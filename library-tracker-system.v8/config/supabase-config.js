/**
 * Supabase connection settings.
 * The publishable key is safe to use in the browser — data is protected
 * by the Row Level Security (RLS) policies in the database, not by hiding this key.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const SUPABASE_URL = 'https://iokvwmgnebosmohhpywu.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Ux_UWJ51I52AciGT41tjQQ_d3mh_POx';

// A password-reset email link must open the reset page. If Supabase sent the user to another page
// (for example the Site URL), forward the link — with its token — to the reset page.
const resetPasswordPageUrl = new URL('../pages/authentication/reset-password.html', import.meta.url);
const isResetLinkOnWrongPage = window.location.hash.includes('type=recovery') && window.location.pathname !== resetPasswordPageUrl.pathname;
if (isResetLinkOnWrongPage) window.location.replace(resetPasswordPageUrl.href + window.location.hash);

// One shared client for the whole app. The login session is kept in sessionStorage, so it ends when the
// browser tab is closed and the next person on a shared computer is not signed in as the previous user.
export const supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { storage: window.sessionStorage, detectSessionInUrl: !isResetLinkOnWrongPage },
});

// Google Books API (no key needed for light use)
export const GOOGLE_BOOKS_API_URL = 'https://www.googleapis.com/books/v1/volumes';

export const APPLICATION_NAME = 'Library Tracker System';
export const LIBRARY_TIME_ZONE = 'Asia/Kuala_Lumpur';

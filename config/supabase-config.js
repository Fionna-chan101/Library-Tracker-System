/**
 * Supabase connection settings.
 * The publishable key is safe to use in the browser — data is protected
 * by the Row Level Security (RLS) policies in the database, not by hiding this key.
 */
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';

export const SUPABASE_URL = 'https://iokvwmgnebosmohhpywu.supabase.co';
export const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_Ux_UWJ51I52AciGT41tjQQ_d3mh_POx';

// One shared client for the whole app (keeps the login session in localStorage)
export const supabaseClient = createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true },
});

// Google Books API (no key needed for light use)
export const GOOGLE_BOOKS_API_URL = 'https://www.googleapis.com/books/v1/volumes';

export const APPLICATION_NAME = 'Library Tracker System';
export const LIBRARY_TIME_ZONE = 'Asia/Kuala_Lumpur';

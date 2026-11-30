/**
 * Google Books API — fetch book details automatically from an ISBN.
 * Docs: https://developers.google.com/books/docs/v1/using
 */
import { GOOGLE_BOOKS_API_URL } from '../../config/supabase-config.js';

/** Keep only digits and X, e.g. "978-0-13-235088-4" → "9780132350884" */
export function normaliseIsbn(isbnText) {
  return String(isbnText || '').toUpperCase().replace(/[^0-9X]/g, '');
}

export function isValidIsbn(isbnText) {
  const isbn = normaliseIsbn(isbnText);
  return isbn.length === 10 || isbn.length === 13;
}

/**
 * Returns book metadata in the same shape as our `books` table, or null when not found.
 */
export async function fetchBookMetadataByIsbn(isbnText) {
  const isbn = normaliseIsbn(isbnText);
  if (!isValidIsbn(isbn)) throw new Error('Please enter a valid 10- or 13-digit ISBN.');

  const response = await fetch(`${GOOGLE_BOOKS_API_URL}?q=isbn:${isbn}&maxResults=1`);
  if (!response.ok) throw new Error('Google Books is not responding right now. Please try again or fill in the details by hand.');
  const searchResult = await response.json();
  const volumeInformation = searchResult.items?.[0]?.volumeInfo;
  if (!volumeInformation) return null;

  // Prefer the larger thumbnail and force https
  const coverImageUrl = (volumeInformation.imageLinks?.thumbnail || volumeInformation.imageLinks?.smallThumbnail || '')
    .replace('http://', 'https://').replace('&edge=curl', '');

  return {
    isbn,
    title: [volumeInformation.title, volumeInformation.subtitle].filter(Boolean).join(': '),
    authors: (volumeInformation.authors || []).join(', '),
    publisher: volumeInformation.publisher || '',
    published_year: (volumeInformation.publishedDate || '').slice(0, 4),
    category: (volumeInformation.categories || [])[0] || '',
    description: volumeInformation.description || '',
    page_count: volumeInformation.pageCount || null,
    cover_image_url: coverImageUrl || `https://covers.openlibrary.org/b/isbn/${isbn}-M.jpg`,
  };
}

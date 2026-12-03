/**
 * Catalog helpers shared by the catalog, wishlist and inventory pages.
 */
import { supabaseClient } from '../../config/supabase-config.js';
import { escapeHtml } from './user-interface-helpers.js';

/** Fields we load for a book card / detail view (copies included for availability). */
export const BOOK_FIELDS_WITH_COPIES =
  'id, isbn, title, authors, publisher, published_year, category, description, cover_image_url, page_count, shelf_location, book_status, book_items(id, item_barcode, item_status, item_condition)';

/** Count copies by status → { totalCopies, availableCopies, borrowedCopies, holdCopies } */
export function getAvailabilitySummary(bookItems = []) {
  const circulatingItems = bookItems.filter((bookItem) => bookItem.item_status !== 'archived');
  return {
    totalCopies: circulatingItems.length,
    availableCopies: circulatingItems.filter((bookItem) => bookItem.item_status === 'available').length,
    borrowedCopies: circulatingItems.filter((bookItem) => bookItem.item_status === 'borrowed').length,
    holdCopies: circulatingItems.filter((bookItem) => bookItem.item_status === 'on_hold').length,
  };
}

export function renderAvailabilityBadge(bookItems) {
  const { totalCopies, availableCopies } = getAvailabilitySummary(bookItems);
  if (!totalCopies) return '<span class="status-badge is-neutral">No copies</span>';
  if (availableCopies) return `<span class="status-badge is-success">${availableCopies} of ${totalCopies} available</span>`;
  return '<span class="status-badge is-warning">All on loan</span>';
}

/** Cover image with a text fallback if the image fails to load. */
export function renderBookCover(book) {
  const placeholderHtml = `<span class="book-cover-placeholder">${escapeHtml(book.title)}</span>`;
  if (!book.cover_image_url) return placeholderHtml;
  return `<img src="${escapeHtml(book.cover_image_url)}" alt="Cover of ${escapeHtml(book.title)}" loading="lazy"
            onerror="this.outerHTML='<span class=&quot;book-cover-placeholder&quot;>Cover unavailable</span>'">`;
}

/** Remove characters that would break a PostgREST .or() filter. */
export function cleanSearchText(searchText) {
  return String(searchText || '').replace(/[,()*%\\]/g, ' ').trim();
}

/** Ids of books in the signed-in user's wishlist (as a Set). */
export async function fetchWishlistBookIds(userId) {
  const { data } = await supabaseClient.from('wishlist_items').select('book_id').eq('user_id', userId);
  return new Set((data || []).map((wishlistItem) => wishlistItem.book_id));
}

export async function addBookToWishlist(userId, bookId) {
  const { error } = await supabaseClient.from('wishlist_items').insert({ user_id: userId, book_id: bookId });
  if (error && !/duplicate/i.test(error.message)) throw error;
}

export async function removeBookFromWishlist(userId, bookId) {
  const { error } = await supabaseClient.from('wishlist_items').delete().eq('user_id', userId).eq('book_id', bookId);
  if (error) throw error;
}

export const ERROR_REPORT_CATEGORIES = {
  wrong_information: 'Wrong book information',
  missing_item: 'Book missing from shelf',
  damaged_item: 'Damaged copy',
  wrong_shelf: 'Book on the wrong shelf',
  other: 'Something else',
};

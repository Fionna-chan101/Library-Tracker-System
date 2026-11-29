/**
 * Module 2 — Saved List (flowchart 2.4 Student).
 * Student Select saved list in Catalogue Dashboard → Retrieve saved item and item details → Display saved item list
 * → Click "Remove" icon of specific item → Display confirmation prompt → Decision: Confirm delete from saved list?
 *     Yes → Update item deleted from saved list → Display item removed message → End
 *     No  → Display "Account Deletion Error" (as drawn; shown as "removal cancelled") → End
 */
import { supabaseClient } from '../../../config/supabase-config.js';
import { startProtectedPage } from '../../../components/application-shell.js';
import { subscribeToTableChanges } from '../../core/realtime-sync.js';
import { reserveBookFlow } from '../../modules/module-3-borrowing-and-reservations.js';
import { getAvailabilitySummary, removeBookFromWishlist, renderAvailabilityBadge, renderBookCover } from '../../core/catalog-helpers.js';
import {
  confirmAction, escapeHtml, fetchLibraryPolicies, formatDate, getErrorMessage, icon, refreshIcons, renderEmptyState, renderLoadingState, showToast,
} from '../../core/user-interface-helpers.js';

// Start → Student Select saved list in Catalogue Dashboard
const userProfile = await startProtectedPage({ allowedRoles: ['student'], activePageKey: 'wishlist', pageTitle: 'Saved List' });
const wishlistContainer = document.getElementById('wishlist-container');

async function loadWishlist() {
  // Step: Retrieve saved item and item details
  wishlistContainer.innerHTML = renderLoadingState();
  const { data: wishlistItems, error } = await supabaseClient.from('wishlist_items')
    .select('created_at, books(id, title, authors, cover_image_url, shelf_location, book_items(item_status))')
    .eq('user_id', userProfile.id).order('created_at', { ascending: false });

  if (error) { wishlistContainer.innerHTML = renderEmptyState({ iconName: 'circle-alert', title: getErrorMessage(error) }); refreshIcons(); return; }
  if (!wishlistItems.length) {
    wishlistContainer.innerHTML = renderEmptyState({
      iconName: 'heart', title: 'Your wishlist is empty', message: 'Tap the heart on any book in the catalog to save it here.',
      actionHtml: '<a class="button button-primary button-small" href="../shared/catalog.html">Explore Catalog</a>',
    });
    refreshIcons();
    return;
  }

  // Output: Display saved item list
  wishlistContainer.innerHTML = `<ul class="item-list">${wishlistItems.map(({ created_at: savedAt, books: book }) => {
    // Flowchart 3.1 Student starts from here too (Select Book → Reserve); "Book Available?" is decided in the flow
    const { totalCopies } = getAvailabilitySummary(book.book_items);
    const canReserve = totalCopies > 0;
    return `
      <li class="item-list-row" style="align-items:flex-start">
        <div class="book-cover" style="width:56px;border-radius:6px;flex-shrink:0">${renderBookCover(book)}</div>
        <div class="item-list-content">
          <p class="item-list-title">${escapeHtml(book.title)}</p>
          <p class="item-list-meta">${escapeHtml(book.authors || '')}</p>
          <p class="item-list-meta">${escapeHtml(book.shelf_location || '')} · saved ${formatDate(savedAt)}</p>
          <div class="cluster" style="margin-top:0.4rem">
            ${renderAvailabilityBadge(book.book_items)}
            ${canReserve ? `<button class="button button-primary button-small" data-reserve-book="${book.id}" data-book-title="${escapeHtml(book.title)}">${icon('bookmark-plus')} Reserve</button>` : ''}
            <button class="button button-ghost button-small" data-remove-book="${book.id}" data-book-title="${escapeHtml(book.title)}" aria-label="Remove ${escapeHtml(book.title)} from saved list">${icon('trash-2')} Remove</button>
          </div>
        </div>
      </li>`;
  }).join('')}</ul>`;
  refreshIcons();
}

wishlistContainer.addEventListener('click', async (event) => {
  const removeButton = event.target.closest('[data-remove-book]');
  const reserveButton = event.target.closest('[data-reserve-book]');
  try {
    if (removeButton) {
      // Input: Click "Remove" icon of specific item → Output: Display confirmation prompt
      const isRemovalConfirmed = await confirmAction({
        title: 'Confirm delete from saved list?',
        message: `Remove "${removeButton.dataset.bookTitle}" from your saved list?`,
        confirmLabel: 'Remove', isDanger: true,
      });
      // Step: Decision - Confirm delete from saved list?
      if (!isRemovalConfirmed) {
        // No → Display "Account Deletion Error" (flowchart label) → End
        showToast('Removal cancelled — the item is still in your saved list.', 'warning');
        return;
      }
      // Yes → Update item deleted from saved list → Display item removed message → End
      await removeBookFromWishlist(userProfile.id, removeButton.dataset.removeBook);
      showToast('Item removed from your saved list.');
      loadWishlist();
    }
    if (reserveButton) {
      const libraryPolicies = await fetchLibraryPolicies();
      await reserveBookFlow({ id: reserveButton.dataset.reserveBook, title: reserveButton.dataset.bookTitle }, libraryPolicies.reservation_hold_days);
      loadWishlist();
    }
  } catch (actionError) {
    showToast(getErrorMessage(actionError), 'error');
  }
});

loadWishlist();

// Real-time: re-fetch from Supabase whenever these tables change (see js/core/realtime-sync.js)
subscribeToTableChanges({ channelName: 'wishlist', tableNames: ['wishlist_items', 'books', 'book_items'], onChange: loadWishlist });

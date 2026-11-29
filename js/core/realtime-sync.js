/**
 * Real-time sync: re-fetch a page's data whenever one of its Supabase tables changes.
 *
 * Uses Supabase Realtime ("postgres_changes"). The tables are added to the
 * supabase_realtime publication by database/05-realtime.sql.
 * Realtime respects RLS, so a student only receives changes to rows they are allowed to read.
 * For data that depends on other people's rows (room availability, event seat counts),
 * pass fallbackIntervalMilliseconds to also re-fetch on a timer.
 *
 * Usage:
 *   subscribeToTableChanges({ channelName: 'catalog', tableNames: ['books', 'book_items'], onChange: loadBooks });
 */
import { supabaseClient } from '../../config/supabase-config.js';

export function subscribeToTableChanges({ channelName, tableNames, onChange, fallbackIntervalMilliseconds = 0 }) {
  let refreshTimeoutId = null;

  // Many rows can change at once (e.g. a return updates borrowings, book_items and fines) → refresh once
  function scheduleRefresh() {
    clearTimeout(refreshTimeoutId);
    refreshTimeoutId = setTimeout(() => {
      Promise.resolve(onChange()).catch((refreshError) => console.error('Real-time refresh failed', refreshError));
    }, 400);
  }

  const realtimeChannel = supabaseClient.channel(`${channelName}-${Math.random().toString(36).slice(2, 8)}`);
  tableNames.forEach((tableName) => {
    realtimeChannel.on('postgres_changes', { event: '*', schema: 'public', table: tableName }, scheduleRefresh);
  });
  realtimeChannel.subscribe((subscriptionStatus) => {
    if (subscriptionStatus === 'CHANNEL_ERROR' || subscriptionStatus === 'TIMED_OUT') {
      console.warn(`Realtime channel "${channelName}" is ${subscriptionStatus}. Data will refresh when you return to the tab.`);
    }
  });

  // Also refresh when the user comes back to the tab (covers lost connections and sleeping phones)
  const handleVisibilityChange = () => { if (document.visibilityState === 'visible') scheduleRefresh(); };
  document.addEventListener('visibilitychange', handleVisibilityChange);

  const fallbackIntervalId = fallbackIntervalMilliseconds ? setInterval(scheduleRefresh, fallbackIntervalMilliseconds) : null;

  return function unsubscribeFromTableChanges() {
    clearTimeout(refreshTimeoutId);
    if (fallbackIntervalId) clearInterval(fallbackIntervalId);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    supabaseClient.removeChannel(realtimeChannel);
  };
}

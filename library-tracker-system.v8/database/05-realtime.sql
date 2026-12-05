-- =====================================================================
-- Library Tracker System — 05: Supabase Realtime
-- Adds every app table to the "supabase_realtime" publication so open pages
-- update by themselves when a row is inserted, updated or deleted.
-- Realtime respects RLS: each user only receives changes to rows they can read.
-- Safe to re-run.
-- =====================================================================
do $$
declare table_name text;
begin
  foreach table_name in array array[
    'library_policies','account_activity','profiles','staff_attendance','books','book_items','wishlist_items','acquisition_requests','item_error_reports',
    'borrowings','reservations','fines','payment_requests','fine_reports','facilities','facility_bookings',
    'facility_maintenance_periods','user_notifications','events','event_registrations','event_feedback']
  loop
    if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = table_name) then
      execute format('alter publication supabase_realtime add table public.%I', table_name);
    end if;
  end loop;
end $$;

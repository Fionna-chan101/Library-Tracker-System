-- =====================================================================
-- Library Tracker System — 03: Row Level Security (RLS)
-- Students see and change only their own rows; staff see and manage everything.
-- Safe to re-run: it removes this app's policies first, then creates them again.
-- =====================================================================

do $$
declare
  table_name text;
  policy_record record;
begin
  foreach table_name in array array[
    'library_policies','account_activity','profiles','staff_attendance','books','book_items','wishlist_items','acquisition_requests','item_error_reports',
    'borrowings','reservations','fines','payment_requests','fine_reports','facilities','facility_bookings',
    'facility_maintenance_periods','user_notifications','events','event_registrations','event_feedback']
  loop
    execute format('alter table public.%I enable row level security', table_name);
    for policy_record in select policyname from pg_policies where schemaname = 'public' and tablename = table_name loop
      execute format('drop policy %I on public.%I', policy_record.policyname, table_name);
    end loop;
  end loop;
end $$;

-- ---------- Account activity (history): read only; rows are written by database triggers and functions ----------
create policy "Users read own activity, staff read all" on public.account_activity for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));

-- ---------- Library rules ----------
create policy "Anyone can read library policies" on public.library_policies for select to anon, authenticated using (true);
create policy "Staff update library policies" on public.library_policies for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- ---------- M1 Profiles (rows are created by the on_auth_user_created trigger, never by the browser) ----------
create policy "Users read own profile, staff read all" on public.profiles for select to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()));
create policy "Users update own profile, staff update all" on public.profiles for update to authenticated
  using (id = (select auth.uid()) or (select public.is_staff()))
  with check (id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff delete profiles" on public.profiles for delete to authenticated using ((select public.is_staff()));

-- ---------- M1 Staff attendance (rows are written by record_staff_clock_event) ----------
create policy "Staff read attendance" on public.staff_attendance for select to authenticated
  using ((select public.is_staff()));

-- ---------- M2 Catalog: public reading, staff manage ----------
create policy "Anyone can read books" on public.books for select to anon, authenticated using (true);
create policy "Staff insert books" on public.books for insert to authenticated with check ((select public.is_staff()));
create policy "Staff update books" on public.books for update to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Staff delete books" on public.books for delete to authenticated using ((select public.is_staff()));

create policy "Anyone can read book items" on public.book_items for select to anon, authenticated using (true);
create policy "Staff insert book items" on public.book_items for insert to authenticated with check ((select public.is_staff()));
create policy "Staff update book items" on public.book_items for update to authenticated using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Staff delete book items" on public.book_items for delete to authenticated using ((select public.is_staff()));

create policy "Users manage own wishlist" on public.wishlist_items for all to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "Staff read wishlists" on public.wishlist_items for select to authenticated using ((select public.is_staff()));

create policy "Users read own requests, staff read all" on public.acquisition_requests for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Users create own requests" on public.acquisition_requests for insert to authenticated
  with check (user_id = (select auth.uid()) and request_status = 'pending' and staff_response is null);
create policy "Staff update requests" on public.acquisition_requests for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Users delete own pending requests, staff delete any" on public.acquisition_requests for delete to authenticated
  using ((user_id = (select auth.uid()) and request_status = 'pending') or (select public.is_staff()));

create policy "Users read own reports, staff read all" on public.item_error_reports for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Users create own reports" on public.item_error_reports for insert to authenticated
  with check (user_id = (select auth.uid()) and report_status = 'open' and staff_response is null);
create policy "Staff update reports" on public.item_error_reports for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Users delete own open reports, staff delete any" on public.item_error_reports for delete to authenticated
  using ((user_id = (select auth.uid()) and report_status = 'open') or (select public.is_staff()));

-- ---------- M3 Borrowing (student changes go through functions in 04) ----------
create policy "Users read own borrowings, staff read all" on public.borrowings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage borrowings" on public.borrowings for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

create policy "Users read own reservations, staff read all" on public.reservations for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage reservations" on public.reservations for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- ---------- M4 Fines ----------
create policy "Users read own fines, staff read all" on public.fines for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage fines" on public.fines for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Payment requests: students create / edit / cancel their own ONLY through the functions in 04 (flowcharts 4.1, 4.3, 4.4 Student)
create policy "Users read own payment requests, staff read all" on public.payment_requests for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage payment requests" on public.payment_requests for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Fine reports (Report Issue on a fine): a student reports only their OWN fine, as Pending with no staff reply;
-- staff read all reports and set Resolved / Rejected with a reply
create policy "Users read own fine reports, staff read all" on public.fine_reports for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Users report own fines" on public.fine_reports for insert to authenticated
  with check (user_id = (select auth.uid()) and report_status = 'pending' and staff_response is null
              and exists (select 1 from public.fines where fines.id = fine_id and fines.user_id = (select auth.uid())));
create policy "Staff update fine reports" on public.fine_reports for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Staff delete fine reports" on public.fine_reports for delete to authenticated
  using ((select public.is_staff()));

-- ---------- M5 Facilities ----------
create policy "Anyone can read facilities" on public.facilities for select to anon, authenticated using (true);
create policy "Staff manage facilities" on public.facilities for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Students book, move and cancel only through book_facility / update_facility_booking_time / cancel_facility_booking
create policy "Users read own bookings, staff read all" on public.facility_bookings for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage bookings" on public.facility_bookings for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Everyone signed in sees maintenance periods (they block timeslots); staff add them through create_maintenance_notice
create policy "Signed-in users read maintenance periods" on public.facility_maintenance_periods for select to authenticated using (true);
create policy "Staff manage maintenance periods" on public.facility_maintenance_periods for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Notifications are written by database functions; users read their own and mark them read with mark_my_notifications_read
create policy "Users read own notifications" on public.user_notifications for select to authenticated
  using (user_id = (select auth.uid()));

-- ---------- M6 Events ----------
create policy "Anyone can read events" on public.events for select to anon, authenticated using (true);
create policy "Staff manage events" on public.events for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Students register / cancel only through register_for_event and cancel_event_registrations
create policy "Users read own registrations, staff read all" on public.event_registrations for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff manage registrations" on public.event_registrations for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

-- Students send feedback only through send_event_feedback (flowchart 6.3 Student)
create policy "Users read own feedback, staff read all" on public.event_feedback for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Staff delete feedback" on public.event_feedback for delete to authenticated
  using ((select public.is_staff()));

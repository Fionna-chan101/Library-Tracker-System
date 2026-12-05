-- =====================================================================
-- UPGRADE: Module 4 "Report Issue" on a fine (Student Fine Report)
-- Run ONCE on the existing Supabase project: SQL Editor → New query → paste this whole file → Run.
--   • New table public.fine_reports: a student reports an incorrect or unfair fine (reason + explanation);
--     staff set it to Resolved or Rejected with a reply.
--   • Row Level Security: students create and read only reports on their OWN fines; staff read and update all.
--   • updated_at trigger and Supabase Realtime, like the other tables.
-- Nothing else is changed. Runs in one transaction and is safe to run twice.
-- =====================================================================

begin;

create table if not exists public.fine_reports (
  id                   uuid primary key default gen_random_uuid(),
  fine_id              uuid not null references public.fines (id) on delete cascade,
  user_id              uuid not null references public.profiles (id) on delete cascade,
  report_reason        text not null check (report_reason in ('already_returned', 'wrong_amount', 'not_my_fine', 'damaged_before_loan', 'already_paid', 'other')),
  report_description   text not null check (length(trim(report_description)) between 10 and 500),
  report_status        text not null default 'pending' check (report_status in ('pending', 'resolved', 'rejected')),
  staff_response       text,
  created_at           timestamptz not null default now(),
  updated_at           timestamptz not null default now()
);
-- only one report under review per fine (a new one can be sent after staff answer)
create unique index if not exists fine_reports_one_pending_per_fine on public.fine_reports (fine_id) where report_status = 'pending';
create index if not exists fine_reports_user_id_idx on public.fine_reports (user_id);

-- updated_at is set automatically on every change (same function as the other tables, from file 02)
drop trigger if exists set_fine_reports_updated_at on public.fine_reports;
create trigger set_fine_reports_updated_at before update on public.fine_reports for each row execute function public.set_updated_at();

-- Row Level Security (same rules as in file 03)
alter table public.fine_reports enable row level security;
drop policy if exists "Users read own fine reports, staff read all" on public.fine_reports;
drop policy if exists "Users report own fines" on public.fine_reports;
drop policy if exists "Staff update fine reports" on public.fine_reports;
drop policy if exists "Staff delete fine reports" on public.fine_reports;
create policy "Users read own fine reports, staff read all" on public.fine_reports for select to authenticated
  using (user_id = (select auth.uid()) or (select public.is_staff()));
create policy "Users report own fines" on public.fine_reports for insert to authenticated
  with check (user_id = (select auth.uid()) and report_status = 'pending' and staff_response is null
              and exists (select 1 from public.fines where fines.id = fine_id and fines.user_id = (select auth.uid())));
create policy "Staff update fine reports" on public.fine_reports for update to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));
create policy "Staff delete fine reports" on public.fine_reports for delete to authenticated
  using ((select public.is_staff()));

-- Supabase Realtime: open pages refresh when a report is sent or answered
do $$
begin
  if not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'fine_reports') then
    alter publication supabase_realtime add table public.fine_reports;
  end if;
end $$;

commit;

-- Tell Supabase (PostgREST) about the new table now, so the app can use it straight away
notify pgrst, 'reload schema';

-- Check: the table exists with RLS on and 4 policies (expect: fine_reports | true | 4)
select c.relname as table_name, c.relrowsecurity as rls_enabled,
       (select count(*) from pg_policies p where p.schemaname = 'public' and p.tablename = 'fine_reports') as policy_count
from pg_class c where c.oid = 'public.fine_reports'::regclass;

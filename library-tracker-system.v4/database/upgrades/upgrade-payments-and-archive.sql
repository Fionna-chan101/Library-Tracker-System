-- =====================================================================
-- UPGRADE (30 Nov, evening): simulated fine payment + "Unarchive / Restore" for archived books
-- Run once in Supabase → SQL Editor → New query → paste → Run. Safe to run twice.
-- =====================================================================
begin;

-- 1. Students now pay in one step (pay_fine), so the old payment-request functions are no longer used
drop function if exists public.create_payment_request(uuid, text, numeric, text, date);
drop function if exists public.update_payment_request(uuid, text, numeric, text, date);
drop function if exists public.cancel_payment_request(uuid);
drop function if exists public.get_payment_details_error(public.fines, text, numeric, text, date);

-- 2. Pay a fine (simulated): mock transaction reference, fine set to Paid, balance updated
create or replace function public.pay_fine(p_fine_id uuid, p_payment_method text)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  fine public.fines;
  transaction_reference text;
  new_payment public.payment_requests;
  new_outstanding_balance numeric;
begin
  select * into fine from public.fines where id = p_fine_id for update;
  if fine.id is null or fine.user_id <> (select auth.uid()) then raise exception 'Fine not found.'; end if;
  if fine.fine_status <> 'unpaid' then raise exception 'This fine is already %.', fine.fine_status; end if;
  if p_payment_method not in ('online_banking', 'e_wallet', 'card') then raise exception 'Please choose a payment method.'; end if;

  -- Mock transaction reference, e.g. SIM-20261130-4F9A1C
  transaction_reference := 'SIM-' || to_char(now() at time zone 'Asia/Kuala_Lumpur', 'YYYYMMDD') || '-' || upper(substr(md5(gen_random_uuid()::text), 1, 6));

  insert into public.payment_requests (fine_id, user_id, payment_amount, payment_method, payment_reference, payment_date, request_status, reviewed_at)
  values (fine.id, fine.user_id, fine.fine_amount, p_payment_method, transaction_reference, public.library_today(), 'approved', now())
  returning * into new_payment;

  update public.fines set fine_status = 'paid', paid_at = now() where id = fine.id;
  new_outstanding_balance := public.update_outstanding_balance(fine.user_id);

  return jsonb_build_object(
    'payment_id', new_payment.id, 'payment_reference', transaction_reference, 'payment_amount', fine.fine_amount,
    'payment_method', p_payment_method, 'paid_at', new_payment.created_at, 'fine_type', fine.fine_type,
    'fine_reason', fine.fine_reason, 'outstanding_balance', new_outstanding_balance);
end; $$;

-- 3. Unarchive / Restore an archived book
create or replace function public.restore_book_record(p_book_id uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  restored_copy_count integer;
begin
  if not public.is_staff() then raise exception 'Only staff can restore records.'; end if;
  update public.books set book_status = 'active' where id = p_book_id and book_status = 'archived';
  if not found then raise exception 'This book is not archived (it may have been restored already).'; end if;

  update public.book_items set item_status = 'available' where book_id = p_book_id and item_status = 'archived';
  get diagnostics restored_copy_count = row_count;
  return jsonb_build_object('restored', true, 'restored_copy_count', restored_copy_count);
end; $$;

revoke execute on function public.pay_fine(uuid, text) from public, anon;
grant  execute on function public.pay_fine(uuid, text) to authenticated;
revoke execute on function public.restore_book_record(uuid) from public, anon;
grant  execute on function public.restore_book_record(uuid) to authenticated;

commit;

notify pgrst, 'reload schema';

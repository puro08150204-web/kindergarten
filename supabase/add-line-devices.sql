begin;

alter table public.loan_line_reminders add column if not exists enabled boolean not null default true;
create table if not exists public.line_reminder_devices (
  token_hash text primary key,
  borrower_id uuid not null references public.borrowers(id) on delete cascade,
  borrower_name text not null,
  line_user_id text not null,
  expires_at timestamptz not null default now() + interval '180 days'
);
alter table public.line_reminder_devices enable row level security;
revoke all on public.line_reminder_devices from public, anon, authenticated;
grant select, insert, update, delete on public.line_reminder_devices to service_role;

create or replace function public.bind_line_device_loans(
  loan_ids uuid[], device_key text, verified_user text
) returns boolean language plpgsql set search_path = '' as $$
declare
  reader public.borrowers%rowtype;
  recipient text;
begin
  if coalesce(cardinality(loan_ids), 0) not between 1 and 3 or device_key is null then
    return false;
  end if;
  select b.* into reader from public.borrowers b join public.loans l on l.borrower_id = b.id
  where l.id = loan_ids[1] for update of b;
  if not found or (select count(*) from public.loans l
    where l.id = any(loan_ids) and l.borrower_id = reader.id and l.returned_at is null
  ) <> cardinality(loan_ids) then return false; end if;
  if verified_user is null then
    select d.line_user_id into recipient from public.line_reminder_devices d
    where d.token_hash = device_key and d.borrower_id = reader.id
      and d.borrower_name = reader.borrower_last_name and d.expires_at > now() for update;
    if not found then return false; end if;
  else
    recipient := verified_user;
    insert into public.line_reminder_devices(token_hash, borrower_id, borrower_name, line_user_id)
    values(device_key, reader.id, reader.borrower_last_name, recipient);
  end if;
  insert into public.loan_line_reminders(loan_id, line_user_id)
  select unnest(loan_ids), recipient;
  return true;
end;
$$;

create or replace function public.stop_line_device_reminders(device_key text)
returns boolean language plpgsql set search_path = '' as $$
declare
  device public.line_reminder_devices%rowtype;
begin
  select * into device from public.line_reminder_devices where token_hash = device_key;
  if not found then return false; end if;
  perform 1 from public.borrowers where id = device.borrower_id for update;
  delete from public.line_reminder_devices
    where borrower_id = device.borrower_id and line_user_id = device.line_user_id;
  update public.loan_line_reminders r set enabled = false from public.loans l
    where l.id = r.loan_id and l.borrower_id = device.borrower_id
      and l.returned_at is null and r.line_user_id = device.line_user_id;
  return true;
end;
$$;
revoke all on function public.bind_line_device_loans(uuid[], text, text), public.stop_line_device_reminders(text) from public, anon, authenticated;
grant execute on function public.bind_line_device_loans(uuid[], text, text), public.stop_line_device_reminders(text) to service_role;

create or replace function public.claim_line_due_soon_reminder(target_user text, claim_id uuid)
returns table (title text, due_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  budget_month date := date_trunc('month', now() at time zone 'Asia/Tokyo')::date;
  target_day date := (now() at time zone 'Asia/Taipei')::date + 3;
  target_start timestamptz := target_day::timestamp at time zone 'Asia/Taipei';
  target_end timestamptz := (target_day + 1)::timestamp at time zone 'Asia/Taipei';
  used integer;
  claimed_count integer;
begin
  if target_user is null or claim_id is null then return; end if;

  insert into public.line_reminder_budget (month, attempts) values (budget_month, 0)
  on conflict (month) do nothing;
  select attempts into used from public.line_reminder_budget
    where month = budget_month for update;
  if used >= 200 then return; end if;

  return query
    with claimed as (
      update public.loan_line_reminders r
      set due_soon_for = l.due_at, due_soon_claim = claim_id
      from public.loans l
      where r.loan_id = l.id and r.line_user_id = target_user
        and r.enabled and l.returned_at is null
        and l.due_at >= target_start and l.due_at < target_end
        and r.due_soon_for is distinct from l.due_at
      returning l.book_id, l.due_at
    )
    select b.title, c.due_at from claimed c join public.books b on b.id = c.book_id
    order by c.due_at, b.title;

  get diagnostics claimed_count = row_count;
  if claimed_count > 0 then
    update public.line_reminder_budget set attempts = attempts + 1 where month = budget_month;
  end if;
end;
$$;

revoke all on function public.claim_line_due_soon_reminder(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_line_due_soon_reminder(text, uuid) to service_role;

commit;

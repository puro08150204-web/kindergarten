create table if not exists public.loan_line_reminders (
  loan_id uuid primary key references public.loans(id) on delete cascade,
  line_user_id text not null,
  reminder_claim uuid
);

create index if not exists loan_line_reminders_pending
  on public.loan_line_reminders (line_user_id) where reminder_claim is null;

create table if not exists public.line_reminder_budget (
  month date primary key,
  attempts integer not null
);

alter table public.loan_line_reminders enable row level security;
alter table public.line_reminder_budget enable row level security;
revoke all on public.loan_line_reminders, public.line_reminder_budget from anon, authenticated;
grant select, insert, update on public.loan_line_reminders to service_role;

create or replace function public.claim_line_reminder(target_user text, claim_id uuid)
returns table (title text, due_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
declare
  budget_month date := date_trunc('month', now() at time zone 'Asia/Tokyo')::date;
  used integer;
  claimed_count integer;
begin
  insert into public.line_reminder_budget (month, attempts) values (budget_month, 0)
  on conflict (month) do nothing;
  select attempts into used from public.line_reminder_budget
    where month = budget_month for update;
  if used >= 200 then return; end if;

  return query
    with claimed as (
      update public.loan_line_reminders r set reminder_claim = claim_id
      from public.loans l
      where r.loan_id = l.id and r.line_user_id = target_user and r.reminder_claim is null
        and l.returned_at is null and l.due_at < now()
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

revoke all on function public.claim_line_reminder(text, uuid) from public, anon, authenticated;
grant execute on function public.claim_line_reminder(text, uuid) to service_role;

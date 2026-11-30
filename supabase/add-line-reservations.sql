begin;

alter table public.book_reservations
  alter column email drop not null,
  add column if not exists line_user_id text,
  add column if not exists notification_started_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.book_reservations'::regclass
      and conname = 'book_reservations_contact_check'
  ) then
    alter table public.book_reservations
      add constraint book_reservations_contact_check check (
        (email is not null and line_user_id is null) or
        (email is null and line_user_id is not null and line_user_id ~ '^U[0-9a-fA-F]{32}$')
      );
  end if;
end;
$$;

create unique index if not exists book_reservations_waiting_line_unique
  on public.book_reservations (book_id, line_user_id)
  where status = 'waiting' and line_user_id is not null;

create index if not exists book_reservations_line_waiting_queue
  on public.book_reservations (book_id, created_at, id)
  where status = 'waiting' and line_user_id is not null;

create or replace function public.ensure_line_reservation_book_borrowed()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.line_user_id is not null then
    perform 1 from public.books where id = new.book_id and status = '已借出' for update;
    if not found then
      raise exception 'line_reservation_book_available' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;

create or replace trigger ensure_line_reservation_book_borrowed
  before insert on public.book_reservations for each row
  execute function public.ensure_line_reservation_book_borrowed();

commit;

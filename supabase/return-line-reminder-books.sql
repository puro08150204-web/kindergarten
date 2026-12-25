begin;

-- Commit the selected loans and their shelf status together.
create or replace function public.return_line_reminder_books(
  reminder_id uuid, due_soon boolean, selected_ids uuid[]
)
returns table (loan_id uuid, book_id uuid)
language plpgsql set search_path = '' as $$
declare
  affected integer;
begin
  if coalesce(cardinality(selected_ids), 0) = 0 then
    raise exception 'invalid_reminder_selection';
  end if;

  return query
    update public.loans l set returned_at = now()
    from public.loan_line_reminders r
    where l.id = r.loan_id and l.id = any(selected_ids) and l.returned_at is null
      and (case when due_soon then r.due_soon_claim else r.reminder_claim end) = reminder_id
    returning l.id, l.book_id;
  get diagnostics affected = row_count;
  if affected <> cardinality(selected_ids) then
    raise exception 'invalid_reminder_selection';
  end if;

  update public.books b set status = '在架上'
  where b.id in (select l.book_id from public.loans l where l.id = any(selected_ids))
    and not exists (select 1 from public.loans l where l.book_id = b.id and l.returned_at is null);
end;
$$;

revoke all on function public.return_line_reminder_books(uuid, boolean, uuid[]) from public, anon, authenticated;
grant execute on function public.return_line_reminder_books(uuid, boolean, uuid[]) to service_role;
commit;

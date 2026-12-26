begin;
alter table public.line_reminder_devices alter column expires_at set default 'infinity'::timestamptz;
update public.line_reminder_devices set expires_at = 'infinity'::timestamptz
where expires_at > now() and isfinite(expires_at);
commit;

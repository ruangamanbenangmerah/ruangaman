-- 0003: kunci sinkron Google Sheets (lease) — cegah sinkron paralel & batasi frekuensi pemicu publik
create table public.sheet_sync_state (
  id            integer primary key default 1 check (id = 1),
  running_until timestamptz,
  last_run_at   timestamptz
);
insert into public.sheet_sync_state (id) values (1);
alter table public.sheet_sync_state enable row level security;
revoke all on public.sheet_sync_state from anon, authenticated;

-- true = boleh menjalankan sinkron sekarang. p_min_gap_seconds membatasi pemicu tanpa autentikasi.
create function public.sheet_sync_claim(p_lease_seconds integer, p_min_gap_seconds integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare ok boolean;
begin
  update public.sheet_sync_state
     set running_until = now() + make_interval(secs => p_lease_seconds), last_run_at = now()
   where id = 1
     and (running_until is null or running_until < now())
     and (last_run_at is null or last_run_at < now() - make_interval(secs => p_min_gap_seconds))
  returning true into ok;
  return coalesce(ok, false);
end $$;

create function public.sheet_sync_release() returns void
language sql security definer set search_path = '' as $$
  update public.sheet_sync_state set running_until = null where id = 1
$$;

revoke all on function public.sheet_sync_claim(integer, integer), public.sheet_sync_release() from public, anon, authenticated;
grant execute on function public.sheet_sync_claim(integer, integer), public.sheet_sync_release() to service_role;

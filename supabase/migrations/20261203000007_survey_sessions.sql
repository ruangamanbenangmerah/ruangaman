-- 0007: pelacakan SESI pengisian — yang selesai DAN yang tidak selesai. TANPA isi jawaban (hanya langkah, waktu, perangkat kasar).
create table public.survey_sessions (
  session_id   uuid primary key,                         -- acak, hanya hidup di memori tab
  first_seen   timestamptz not null default now(),
  last_seen    timestamptz not null default now(),
  max_step     smallint not null default 0,              -- langkah terjauh yang sempat dibuka (1..5)
  last_step    smallint,
  completed    boolean not null default false,
  completed_at timestamptz,
  left_flag    boolean not null default false,           -- sempat meninggalkan halaman/tab
  elapsed_ms   integer,
  entry_route  text, src text, device_type text, os text, browser text, country text, region text, language text
);
create index survey_sessions_first_seen_idx on public.survey_sessions (first_seen desc);
alter table public.survey_sessions enable row level security;
revoke all on public.survey_sessions from anon, authenticated;
grant select on public.survey_sessions to authenticated;
create policy sessions_select on public.survey_sessions for select to authenticated using (public.is_staff());

-- upsert idempoten dari server (service_role). Kolom perangkat diisi sekali (coalesce), langkah hanya naik.
create function public.track_session(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid := (p->>'sid')::uuid;
  v_step smallint := nullif(p->>'step', '')::smallint;
  v_done boolean := coalesce((p->>'completed')::boolean, false);
begin
  insert into public.survey_sessions as s (session_id, max_step, last_step, completed, completed_at, left_flag, elapsed_ms,
      entry_route, src, device_type, os, browser, country, region, language)
  values (v_sid, coalesce(v_step, 0), v_step, v_done, case when v_done then now() end, coalesce((p->>'leave')::boolean, false), nullif(p->>'t_ms', '')::int,
      left(p->>'entry_route', 100), left(p->>'src', 100), left(p->>'device_type', 20), left(p->>'os', 60), left(p->>'browser', 60),
      left(p->>'country', 8), left(p->>'region', 100), left(p->>'language', 35))
  on conflict (session_id) do update set
    last_seen    = now(),
    max_step     = greatest(s.max_step, coalesce(excluded.max_step, 0)),
    last_step    = coalesce(excluded.last_step, s.last_step),
    completed    = s.completed or excluded.completed,
    completed_at = coalesce(s.completed_at, excluded.completed_at),
    left_flag    = s.left_flag or excluded.left_flag,
    elapsed_ms   = greatest(coalesce(s.elapsed_ms, 0), coalesce(excluded.elapsed_ms, 0)),
    entry_route  = coalesce(s.entry_route, excluded.entry_route),
    src          = coalesce(s.src, excluded.src),
    device_type  = coalesce(s.device_type, excluded.device_type),
    os           = coalesce(s.os, excluded.os),
    browser      = coalesce(s.browser, excluded.browser),
    country      = coalesce(s.country, excluded.country),
    region       = coalesce(s.region, excluded.region),
    language     = coalesce(s.language, excluded.language);
end $$;
revoke all on function public.track_session(jsonb) from public, anon, authenticated;
grant execute on function public.track_session(jsonb) to service_role;

-- status: completed | in_progress (aktif < 30 menit lalu) | abandoned
create function public._sessions_filtered(p_f jsonb) returns table (
  session_id uuid, first_seen timestamptz, last_seen timestamptz, max_step smallint, last_step smallint, completed boolean, completed_at timestamptz,
  left_flag boolean, elapsed_ms integer, entry_route text, src text, device_type text, os text, browser text, country text, region text, language text, status text)
language sql stable security definer set search_path = '' as $$
  select * from (
    select s.session_id, s.first_seen, s.last_seen, s.max_step, s.last_step, s.completed, s.completed_at, s.left_flag, s.elapsed_ms,
           s.entry_route, s.src, s.device_type, s.os, s.browser, s.country, s.region, s.language,
           case when s.completed then 'completed' when s.last_seen > now() - interval '30 minutes' then 'in_progress' else 'abandoned' end as status
    from public.survey_sessions s
    where (p_f->>'from' is null or s.first_seen >= (p_f->>'from')::timestamptz)
      and (p_f->>'to'   is null or s.first_seen <  (p_f->>'to')::timestamptz)
      and (p_f->>'device_type' is null or (p_f->>'device_type' = '__null__' and s.device_type is null) or s.device_type = p_f->>'device_type')
      and (p_f->>'os'          is null or (p_f->>'os'          = '__null__' and s.os          is null) or s.os          = p_f->>'os')
      and (p_f->>'browser'     is null or (p_f->>'browser'     = '__null__' and s.browser     is null) or s.browser     = p_f->>'browser')
      and (p_f->>'src'         is null or (p_f->>'src'         = '__null__' and s.src         is null) or s.src         = p_f->>'src')
      and (p_f->>'entry_route' is null or (p_f->>'entry_route' = '__null__' and s.entry_route is null) or s.entry_route = p_f->>'entry_route')
      and (p_f->>'country'     is null or (p_f->>'country'     = '__null__' and s.country     is null) or s.country     = p_f->>'country')
      and (p_f->>'region'      is null or (p_f->>'region'      = '__null__' and s.region      is null) or s.region      = p_f->>'region')
      and (p_f->>'language'    is null or (p_f->>'language'    = '__null__' and s.language    is null) or s.language    = p_f->>'language')
  ) x
  where (p_f->>'sstatus' is null or x.status = p_f->>'sstatus')
$$;
revoke all on function public._sessions_filtered(jsonb) from public, anon, authenticated;

create function public.admin_session_stats(p_f jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_tz constant text := 'Asia/Jakarta'; f jsonb := coalesce(p_f, '{}'::jsonb) - 'sstatus';
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;
  with s as (select * from public._sessions_filtered(f)),
  subs as (select count(*) as n from public._filtered(jsonb_build_object('from', f->'from', 'to', f->'to')) )
  select jsonb_build_object(
    'started',     (select count(*) from s),
    'completed',   (select count(*) from s where status = 'completed'),
    'abandoned',   (select count(*) from s where status = 'abandoned'),
    'in_progress', (select count(*) from s where status = 'in_progress'),
    'median_complete_ms', (select (percentile_cont(0.5) within group (order by elapsed_ms))::int from s where status = 'completed' and elapsed_ms is not null),
    'median_abandon_ms',  (select (percentile_cont(0.5) within group (order by elapsed_ms))::int from s where status = 'abandoned' and elapsed_ms is not null),
    'submissions_in_range', (select n from subs),
    'abandoned_at', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by k), '[]'::jsonb) from (select max_step as k, count(*) as n from s where status = 'abandoned' group by 1) x),
    'reach', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by k), '[]'::jsonb) from (select g as k, count(*) filter (where s.max_step >= g) as n from generate_series(1, 5) g, s group by g) x),
    'by_day', (select coalesce(jsonb_agg(jsonb_build_object('k', d, 'started', a, 'completed', c, 'abandoned', b) order by d), '[]'::jsonb)
               from (select (first_seen at time zone v_tz)::date as d, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1) x),
    'by_device_type', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(device_type, '(tidak diketahui)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1) x),
    'by_os', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(os, '(tidak diketahui)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 12) x),
    'by_browser', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(browser, '(tidak diketahui)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 12) x),
    'by_src', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(src, '(tanpa src)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 12) x),
    'by_entry', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(entry_route, '(tidak diketahui)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 12) x)
  ) into r;
  return r;
end $$;
revoke all on function public.admin_session_stats(jsonb) from public, anon;
grant execute on function public.admin_session_stats(jsonb) to authenticated;

create function public.admin_session_list_core(p_f jsonb, p_sort text, p_dir text, p_limit integer, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare col text; dir text; lim integer; total bigint; rows jsonb;
begin
  col := case when p_sort = any (array['first_seen','last_seen','max_step','elapsed_ms','device_type','os','browser','src','entry_route','status']) then p_sort else 'first_seen' end;
  dir := case when lower(coalesce(p_dir, 'desc')) = 'asc' then 'asc' else 'desc' end;
  lim := least(greatest(coalesce(p_limit, 25), 1), 1000);
  select count(*) into total from public._sessions_filtered(coalesce(p_f, '{}'::jsonb));
  execute format($q$
    select coalesce(jsonb_agg(to_jsonb(x) order by rn), '[]'::jsonb) from (
      select t.*, row_number() over (order by t.%I %s nulls last, t.session_id) as rn from public._sessions_filtered($1) t
    ) x where rn > $2 and rn <= $3
  $q$, col, dir) into rows using coalesce(p_f, '{}'::jsonb), greatest(coalesce(p_offset, 0), 0), greatest(coalesce(p_offset, 0), 0) + lim;
  return jsonb_build_object('total', total, 'rows', rows);
end $$;
revoke all on function public.admin_session_list_core(jsonb, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_session_list_core(jsonb, text, text, integer, integer) to service_role;

create function public.admin_session_list(p_f jsonb default '{}'::jsonb, p_sort text default 'first_seen', p_dir text default 'desc', p_limit integer default 25, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;
  return public.admin_session_list_core(p_f, p_sort, p_dir, p_limit, p_offset);
end $$;
revoke all on function public.admin_session_list(jsonb, text, text, integer, integer) from public, anon;
grant execute on function public.admin_session_list(jsonb, text, text, integer, integer) to authenticated;

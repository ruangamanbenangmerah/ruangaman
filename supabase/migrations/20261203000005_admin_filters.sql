-- 0005: mesin filter bersama untuk dashboard admin (statistik, tabel, ekspor memakai logika yang SAMA)
drop function if exists public.admin_stats(timestamptz, timestamptz, boolean);

-- Filter (jsonb): from, to, include_test, include_deleted, device_type, os, browser, src, entry_route, q1, q2, q5,
-- country, region, language, device_model (nilai "__null__" = kosong), q4_has, flag (flagged|clean|dup|unsynced),
-- search (teks q3), dur_min, dur_max (ms)
create function public._filtered(p_f jsonb) returns setof public.submissions
language sql stable security definer set search_path = '' as $$
  select s.* from public.submissions s
  where (coalesce((p_f->>'include_deleted')::boolean, false) or s.deleted_at is null)
    and (coalesce((p_f->>'include_test')::boolean, false) or not s.is_test)
    and (p_f->>'from' is null or s.created_at >= (p_f->>'from')::timestamptz)
    and (p_f->>'to'   is null or s.created_at <  (p_f->>'to')::timestamptz)
    and (p_f->>'device_type'  is null or (p_f->>'device_type'  = '__null__' and s.device_type  is null) or s.device_type  = p_f->>'device_type')
    and (p_f->>'os'           is null or (p_f->>'os'           = '__null__' and s.os           is null) or s.os           = p_f->>'os')
    and (p_f->>'browser'      is null or (p_f->>'browser'      = '__null__' and s.browser      is null) or s.browser      = p_f->>'browser')
    and (p_f->>'src'          is null or (p_f->>'src'          = '__null__' and s.src          is null) or s.src          = p_f->>'src')
    and (p_f->>'entry_route'  is null or (p_f->>'entry_route'  = '__null__' and s.entry_route  is null) or s.entry_route  = p_f->>'entry_route')
    and (p_f->>'q1'           is null or s.q1 = p_f->>'q1')
    and (p_f->>'q2'           is null or (p_f->>'q2'           = '__null__' and s.q2           is null) or s.q2           = p_f->>'q2')
    and (p_f->>'q5'           is null or (p_f->>'q5'           = '__null__' and s.q5           is null) or s.q5           = p_f->>'q5')
    and (p_f->>'country'      is null or (p_f->>'country'      = '__null__' and s.country      is null) or s.country      = p_f->>'country')
    and (p_f->>'region'       is null or (p_f->>'region'       = '__null__' and s.region       is null) or s.region       = p_f->>'region')
    and (p_f->>'language'     is null or (p_f->>'language'     = '__null__' and s.language     is null) or s.language     = p_f->>'language')
    and (p_f->>'device_model' is null or (p_f->>'device_model' = '__null__' and s.device_model is null) or s.device_model = p_f->>'device_model')
    and (p_f->>'q4_has' is null or s.q4 @> array[p_f->>'q4_has'])
    and (p_f->>'flag' is null
         or (p_f->>'flag' = 'flagged'  and s.flag_reason is not null)
         or (p_f->>'flag' = 'clean'    and s.flag_reason is null)
         or (p_f->>'flag' = 'dup'      and s.dup_suspect)
         or (p_f->>'flag' = 'unsynced' and s.sheet_synced_at is null))
    and (p_f->>'search' is null or position(lower(p_f->>'search') in lower(coalesce(s.q3, ''))) > 0)
    and (p_f->>'dur_min' is null or s.duration_ms >= (p_f->>'dur_min')::int)
    and (p_f->>'dur_max' is null or s.duration_ms <= (p_f->>'dur_max')::int)
$$;
revoke all on function public._filtered(jsonb) from public, anon, authenticated;

create function public.admin_stats(p_f jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_tz constant text := 'Asia/Jakarta'; f jsonb := coalesce(p_f, '{}'::jsonb);
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;
  with s as (select * from public._filtered(f)),
  ev as (
    select * from public.events
    where (f->>'from' is null or created_at >= (f->>'from')::timestamptz) and (f->>'to' is null or created_at < (f->>'to')::timestamptz)
  )
  select jsonb_build_object(
    'total',       (select count(*) from s),
    'today',       (select count(*) from s where (created_at at time zone v_tz)::date = (now() at time zone v_tz)::date),
    'last7',       (select count(*) from s where created_at >= now() - interval '7 days'),
    'flagged',     (select count(*) from s where flag_reason is not null),
    'dup_suspect', (select count(*) from s where dup_suspect),
    'q3_filled',   (select count(*) from s where q3 is not null),
    'unsynced',    (select count(*) from s where sheet_synced_at is null),
    'days_active', (select count(distinct (created_at at time zone v_tz)::date) from s),
    'first_at',    (select min(created_at) from s),
    'last_at',     (select max(created_at) from s),
    'median_duration_ms', (select (percentile_cont(0.5) within group (order by duration_ms))::int from s where duration_ms is not null),
    'p90_duration_ms',    (select (percentile_cont(0.9) within group (order by duration_ms))::int from s where duration_ms is not null),

    'by_day',  (select coalesce(jsonb_agg(jsonb_build_object('k', d, 'n', n) order by d), '[]'::jsonb)
                from (select (created_at at time zone v_tz)::date as d, count(*) as n from s group by 1) x),
    'by_week', (select coalesce(jsonb_agg(jsonb_build_object('k', d, 'n', n) order by d), '[]'::jsonb)
                from (select date_trunc('week', created_at at time zone v_tz)::date as d, count(*) as n from s group by 1) x),
    'by_month',(select coalesce(jsonb_agg(jsonb_build_object('k', d, 'n', n) order by d), '[]'::jsonb)
                from (select date_trunc('month', created_at at time zone v_tz)::date as d, count(*) as n from s group by 1) x),
    'by_hour', (select coalesce(jsonb_agg(jsonb_build_object('k', h, 'n', n) order by h), '[]'::jsonb)
                from (select extract(hour from created_at at time zone v_tz)::int as h, count(*) as n from s group by 1) x),
    'by_dow',  (select coalesce(jsonb_agg(jsonb_build_object('k', d, 'n', n) order by d), '[]'::jsonb)
                from (select extract(isodow from created_at at time zone v_tz)::int as d, count(*) as n from s group by 1) x),
    'by_dow_hour', (select coalesce(jsonb_agg(jsonb_build_object('d', d, 'h', h, 'n', n)), '[]'::jsonb)
                from (select extract(isodow from created_at at time zone v_tz)::int as d, extract(hour from created_at at time zone v_tz)::int as h, count(*) as n from s group by 1, 2) x),
    'dur_hist', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by o), '[]'::jsonb)
                from (select case when duration_ms < 30000 then '< 30 dtk' when duration_ms < 60000 then '30–60 dtk' when duration_ms < 120000 then '1–2 mnt'
                                  when duration_ms < 300000 then '2–5 mnt' when duration_ms < 600000 then '5–10 mnt' else '> 10 mnt' end as k,
                             min(case when duration_ms < 30000 then 1 when duration_ms < 60000 then 2 when duration_ms < 120000 then 3
                                      when duration_ms < 300000 then 4 when duration_ms < 600000 then 5 else 6 end) as o, count(*) as n
                      from s where duration_ms is not null group by 1) x),

    'q1', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select q1 as k, count(*) as n from s group by 1) x),
    'q2', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select q2 as k, count(*) as n from s where q2 is not null group by 1) x),
    'q4', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select o as k, count(*) as n from s, unnest(s.q4) as o group by 1) x),
    'q5', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(q5, '(tidak dijawab)') as k, count(*) as n from s group by 1) x),
    'q1_q5', (select coalesce(jsonb_agg(jsonb_build_object('a', a, 'b', b, 'n', n)), '[]'::jsonb) from (select q1 as a, coalesce(q5, '(tidak dijawab)') as b, count(*) as n from s group by 1, 2) x),

    'device_type', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(device_type, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'os',          (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(os, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'browser',     (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(browser, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'device_model',(select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select device_model as k, count(*) as n from s where device_model is not null group by 1 order by 2 desc limit 15) x),
    'src',         (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(src, '(tanpa src)') as k, count(*) as n from s group by 1) x),
    'entry_route', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(entry_route, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'referrer',    (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(referrer_host, '(langsung / tanpa referrer)') as k, count(*) as n from s group by 1 order by 2 desc limit 15) x),
    'region',      (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(country, '?') || ' / ' || coalesce(region, '?') as k, count(*) as n from s group by 1) x),
    'language',    (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(language, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'net_type',    (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(net_type, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'flags',       (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select f2 as k, count(*) as n from s, unnest(string_to_array(s.flag_reason, ';')) as f2 where s.flag_reason is not null group by 1) x),

    'funnel', (select coalesce(jsonb_agg(jsonb_build_object('k', step, 'n', n) order by step), '[]'::jsonb) from (select step, count(distinct session_id) as n from ev where type = 'view' group by 1) x),
    'leave',  (select coalesce(jsonb_agg(jsonb_build_object('k', step, 'n', n) order by step), '[]'::jsonb) from (select step, count(distinct session_id) as n from ev where type = 'leave' group by 1) x),
    'submit_ok_sessions',   (select count(distinct session_id) from ev where type = 'submit_ok'),
    'submit_fail_sessions', (select count(distinct session_id) from ev where type = 'submit_fail'),

    'pipeline', jsonb_build_object(
      'total_all',          (select count(*) from public.submissions),
      'test_rows',          (select count(*) from public.submissions where is_test),
      'deleted_rows',       (select count(*) from public.submissions where deleted_at is not null),
      'outbox_pending',     (select count(*) from public.sheet_outbox where done_at is null),
      'outbox_failing',     (select count(*) from public.sheet_outbox where done_at is null and attempts >= 5),
      'last_submission_at', (select max(created_at) from public.submissions),
      'errors_24h',         (select count(*) from public.error_log where at > now() - interval '24 hours')
    )
  ) into r;
  return r;
end $$;
revoke all on function public.admin_stats(jsonb) from public, anon;
grant execute on function public.admin_stats(jsonb) to authenticated;

-- nilai untuk dropdown filter (tidak bergantung filter aktif)
create function public.admin_facets() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;
  select jsonb_build_object(
    'device_type',  (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct device_type as k from public.submissions where device_type is not null) x),
    'os',           (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct os as k from public.submissions where os is not null) x),
    'browser',      (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct browser as k from public.submissions where browser is not null) x),
    'src',          (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct src as k from public.submissions where src is not null) x),
    'entry_route',  (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct entry_route as k from public.submissions where entry_route is not null) x),
    'region',       (select coalesce(jsonb_agg(jsonb_build_object('country', c, 'region', g) order by c, g), '[]'::jsonb) from (select distinct country as c, region as g from public.submissions where country is not null) x),
    'language',     (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct language as k from public.submissions where language is not null) x)
  ) into r;
  return r;
end $$;
revoke all on function public.admin_facets() from public, anon;
grant execute on function public.admin_facets() to authenticated;

-- daftar respons (halaman + urutan) — inti dipakai juga oleh ekspor CSV server (tanpa cek staff; hanya service_role)
create function public.admin_list_core(p_f jsonb, p_sort text, p_dir text, p_limit integer, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare col text; dir text; lim integer; total bigint; rows jsonb;
begin
  col := case when p_sort = any (array['created_at','duration_ms','q1','q2','q5','device_type','os','browser','entry_route','src','country','region','dup_suspect','is_test']) then p_sort else 'created_at' end;
  dir := case when lower(coalesce(p_dir, 'desc')) = 'asc' then 'asc' else 'desc' end;
  lim := least(greatest(coalesce(p_limit, 25), 1), 1000);
  select count(*) into total from public._filtered(coalesce(p_f, '{}'::jsonb));
  execute format($q$
    select coalesce(jsonb_agg(j order by rn), '[]'::jsonb) from (
      select to_jsonb(t) - 'ip_hash' - 'ua_hash' as j, row_number() over (order by t.%I %s nulls last, t.id) as rn
      from public._filtered($1) t
    ) x where rn > $2 and rn <= $3
  $q$, col, dir) into rows using coalesce(p_f, '{}'::jsonb), greatest(coalesce(p_offset, 0), 0), greatest(coalesce(p_offset, 0), 0) + lim;
  return jsonb_build_object('total', total, 'rows', rows);
end $$;
revoke all on function public.admin_list_core(jsonb, text, text, integer, integer) from public, anon, authenticated;
grant execute on function public.admin_list_core(jsonb, text, text, integer, integer) to service_role;

create function public.admin_list(p_f jsonb default '{}'::jsonb, p_sort text default 'created_at', p_dir text default 'desc', p_limit integer default 25, p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;
  return public.admin_list_core(p_f, p_sort, p_dir, p_limit, p_offset);
end $$;
revoke all on function public.admin_list(jsonb, text, text, integer, integer) from public, anon;
grant execute on function public.admin_list(jsonb, text, text, integer, integer) to authenticated;

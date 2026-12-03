-- 0006: perbaikan 0005 — variabel plpgsql `tz` bentrok dengan kolom submissions.tz (error 42702). Aman dijalankan di atas 0005 lama.
create or replace function public.admin_stats(p_f jsonb default '{}'::jsonb) returns jsonb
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

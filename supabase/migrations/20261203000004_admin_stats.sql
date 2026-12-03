-- 0004: statistik dashboard admin (satu panggilan). Hanya admin/viewer terdaftar (+MFA) — dicek di dalam fungsi.
create function public.admin_stats(p_from timestamptz default null, p_to timestamptz default null, p_include_test boolean default false)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  r  jsonb;
  tz constant text := 'Asia/Jakarta';
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;

  with s as (
    select * from public.submissions
    where deleted_at is null
      and (p_include_test or not is_test)
      and (p_from is null or created_at >= p_from)
      and (p_to   is null or created_at <  p_to)
  ),
  ev as (
    select * from public.events
    where (p_from is null or created_at >= p_from) and (p_to is null or created_at < p_to)
  )
  select jsonb_build_object(
    'total',       (select count(*) from s),
    'today',       (select count(*) from s where (created_at at time zone tz)::date = (now() at time zone tz)::date),
    'last7',       (select count(*) from s where created_at >= now() - interval '7 days'),
    'flagged',     (select count(*) from s where flag_reason is not null),
    'dup_suspect', (select count(*) from s where dup_suspect),
    'q3_filled',   (select count(*) from s where q3 is not null),
    'median_duration_ms', (select (percentile_cont(0.5) within group (order by duration_ms))::int from s where duration_ms is not null),

    'by_day',  (select coalesce(jsonb_agg(jsonb_build_object('k', d, 'n', n) order by d), '[]'::jsonb)
                from (select (created_at at time zone tz)::date as d, count(*) as n from s group by 1) x),
    'by_hour', (select coalesce(jsonb_agg(jsonb_build_object('k', h, 'n', n) order by h), '[]'::jsonb)
                from (select extract(hour from created_at at time zone tz)::int as h, count(*) as n from s group by 1) x),

    'q1', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
           from (select q1 as k, count(*) as n from s group by 1) x),
    'q2', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
           from (select q2 as k, count(*) as n from s where q2 is not null group by 1) x),
    'q4', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
           from (select o as k, count(*) as n from s, unnest(s.q4) as o group by 1) x),
    'q5', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
           from (select coalesce(q5, '(tidak dijawab)') as k, count(*) as n from s group by 1) x),

    'device_type', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
                    from (select coalesce(device_type, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'os',          (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
                    from (select coalesce(os, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'browser',     (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
                    from (select coalesce(browser, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'src',         (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
                    from (select coalesce(src, '(tanpa src)') as k, count(*) as n from s group by 1) x),
    'entry_route', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
                    from (select coalesce(entry_route, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),
    'region',      (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
                    from (select coalesce(country, '?') || ' / ' || coalesce(region, '?') as k, count(*) as n from s group by 1) x),
    'language',    (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb)
                    from (select coalesce(language, '(tidak diketahui)') as k, count(*) as n from s group by 1) x),

    -- corong (sesi unik per langkah), tanpa isi jawaban
    'funnel', (select coalesce(jsonb_agg(jsonb_build_object('k', step, 'n', n) order by step), '[]'::jsonb)
               from (select step, count(distinct session_id) as n from ev where type = 'view' group by 1) x),
    'leave',  (select coalesce(jsonb_agg(jsonb_build_object('k', step, 'n', n) order by step), '[]'::jsonb)
               from (select step, count(distinct session_id) as n from ev where type = 'leave' group by 1) x),
    'submit_ok_sessions',   (select count(distinct session_id) from ev where type = 'submit_ok'),
    'submit_fail_sessions', (select count(distinct session_id) from ev where type = 'submit_fail'),

    -- kesehatan pipeline (tidak terpengaruh filter)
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

revoke all on function public.admin_stats(timestamptz, timestamptz, boolean) from public, anon;
grant execute on function public.admin_stats(timestamptz, timestamptz, boolean) to authenticated;

-- 0008: (1) Pertanyaan survei DINAMIS (definisi berversi + jawaban generik `answers`) dan (2) pelacakan UTM iklan.
-- ADITIF & kompatibel mundur: kolom lama q1..q5 tetap ada; fungsi admin lama tetap mengembalikan semua kunci lama
-- (superset), sehingga dasbor/klien versi lama tetap berjalan selama masa pratinjau.

-- ───────────── UTM / klik iklan (tanpa menyimpan ID klik mentah) ─────────────
alter table public.submissions
  add column utm_source   text check (char_length(utm_source)   <= 100),
  add column utm_medium   text check (char_length(utm_medium)   <= 100),
  add column utm_campaign text check (char_length(utm_campaign) <= 150),
  add column utm_content  text check (char_length(utm_content)  <= 150),
  add column utm_term     text check (char_length(utm_term)     <= 150),
  add column click_id_type text check (char_length(click_id_type) <= 20);
alter table public.survey_sessions
  add column utm_source   text, add column utm_medium text, add column utm_campaign text,
  add column utm_content  text, add column utm_term text, add column click_id_type text;
create index submissions_utm_campaign_idx on public.submissions (utm_campaign) where utm_campaign is not null;

-- ───────────── definisi survei berversi ─────────────
create table public.survey_versions (
  version      integer primary key check (version > 0),
  definition   jsonb not null check (jsonb_typeof(definition) = 'object'),
  status       text not null default 'draft' check (status in ('draft','live','archived')),
  note         text,
  created_by   text,
  created_at   timestamptz not null default now(),
  published_at timestamptz
);
create unique index survey_versions_one_live on public.survey_versions ((true)) where status = 'live';
alter table public.survey_versions enable row level security;
revoke all on public.survey_versions from anon, authenticated;
grant select on public.survey_versions to authenticated;
create policy survey_versions_select on public.survey_versions for select to authenticated using (public.is_staff());

insert into public.survey_versions (version, status, note, published_at, definition) values (1, 'live', 'Versi awal (Q1–Q5)', now(), $def$
{
  "title": "Survei Singkat",
  "questions": [
    {"key":"q1","type":"single","required":true,
     "text":"Menurutmu, apakah ada layanan di sekitarmu untuk orang yang mengalami kekerasan berbasis gender?",
     "options":[{"value":"Ada","label":"Ada"},{"value":"Tidak ada","label":"Tidak ada"},{"value":"Tidak tahu","label":"Tidak tahu"}]},
    {"key":"q2","type":"single","required":true,"showIf":{"q":"q1","eq":"Ada"},
     "text":"Seberapa mudah layanan tersebut kamu jangkau?",
     "options":[{"value":"Sangat sulit","label":"Sangat sulit"},{"value":"Sulit","label":"Sulit"},{"value":"Biasa saja","label":"Biasa saja"},{"value":"Mudah","label":"Mudah"},{"value":"Sangat mudah","label":"Sangat mudah"}]},
    {"key":"q3","type":"text","required":false,"maxLength":2000,
     "text":"Jika seseorang mengalami kekerasan, ke mana ia bisa mencari bantuan?",
     "hint":"Tulis semua yang terpikir olehmu. Tidak ada jawaban benar atau salah.",
     "note":"Setelah lanjut, jawaban ini tidak bisa diubah lagi.",
     "placeholder":"Tulis jawabanmu di sini","inputLabel":"Jawabanmu"},
    {"key":"q4","type":"multi","required":true,"exclusive":["Tidak ada yang aku ketahui"],
     "text":"Dari daftar berikut, layanan mana yang kamu ketahui?","hint":"Boleh pilih lebih dari satu.",
     "options":[{"value":"SAPA 129 (KemenPPPA)","label":"SAPA 129 (KemenPPPA)"},{"value":"UPTD PPA di daerahku","label":"UPTD PPA di daerahku"},{"value":"Polisi (110) / Unit PPA","label":"Polisi (110) / Unit PPA"},{"value":"Layanan darurat (112)","label":"Layanan darurat (112)"},{"value":"Puskesmas / rumah sakit","label":"Puskesmas / rumah sakit"},{"value":"Lembaga bantuan hukum","label":"Lembaga bantuan hukum"},{"value":"Tidak ada yang aku ketahui","label":"Tidak ada yang aku ketahui"}]},
    {"key":"q5","type":"single","required":false,"optionalBadge":true,
     "text":"Apakah kamu atau orang yang kamu kenal pernah menggunakan salah satu layanan tersebut?",
     "options":[{"value":"Ya, aku sendiri","label":"Ya, aku sendiri"},{"value":"Ya, orang yang aku kenal","label":"Ya, orang yang aku kenal"},{"value":"Tidak","label":"Tidak"},{"value":"Lebih memilih tidak menjawab","label":"Lebih memilih tidak menjawab"}]}
  ]
}
$def$::jsonb);

-- ───────────── jawaban generik pada submissions ─────────────
alter table public.submissions
  add column survey_version integer not null default 1 references public.survey_versions(version),
  add column answers jsonb not null default '{}'::jsonb check (jsonb_typeof(answers) = 'object');
alter table public.submissions alter column q1 drop not null;
alter table public.events drop constraint if exists events_step_check;
alter table public.events add constraint events_step_check check (step between 0 and 60);

-- isi `answers` untuk data yang sudah ada (guard lama tidak menyentuh kolom baru)
update public.submissions set answers = jsonb_strip_nulls(jsonb_build_object(
  'q1', q1, 'q2', q2, 'q3', q3, 'q4', case when cardinality(q4) > 0 then to_jsonb(q4) end, 'q5', q5))
where answers = '{}'::jsonb;

-- soft-validate terhadap definisi versi (TIDAK pernah menolak). Klien lama (hanya kolom q1..q5) otomatis dipetakan ke `answers`.
create or replace function public.submissions_before_insert() returns trigger
language plpgsql set search_path = '' as $$
declare
  def jsonb; qd jsonb; k text; val jsonb; el text; bad text[] := '{}';
begin
  if new.answers = '{}'::jsonb and (new.q1 is not null or new.q3 is not null) then
    new.answers := jsonb_strip_nulls(jsonb_build_object('q1', new.q1, 'q2', new.q2, 'q3', nullif(btrim(new.q3), ''),
      'q4', case when cardinality(new.q4) > 0 then to_jsonb(new.q4) end, 'q5', new.q5));
  end if;
  new.q3 := nullif(btrim(new.q3), '');
  new.q3_skipped := coalesce(nullif(btrim(new.answers->>'q3'), '') is null, true);

  select v.definition into def from public.survey_versions v where v.version = new.survey_version;
  if def is null then
    bad := bad || 'unknown_version';
  else
    for k, val in select e.key, e.value from jsonb_each(new.answers) e loop
      select x into qd from jsonb_array_elements(def->'questions') x where x->>'key' = k limit 1;
      if qd is null then bad := bad || ('unknown_key:' || k);
      elsif qd->>'type' in ('single','scale') then
        if jsonb_typeof(val) <> 'string' or not exists (select 1 from jsonb_array_elements(qd->'options') o where o->>'value' = val #>> '{}') then bad := bad || ('unknown_option:' || k); end if;
      elsif qd->>'type' = 'multi' then
        if jsonb_typeof(val) <> 'array' then bad := bad || ('unknown_option:' || k);
        else
          for el in select jsonb_array_elements_text(val) loop
            if not exists (select 1 from jsonb_array_elements(qd->'options') o where o->>'value' = el) then bad := bad || ('unknown_option:' || k); exit; end if;
          end loop;
        end if;
      end if;
    end loop;
  end if;
  if cardinality(bad) > 0 then
    new.flag_reason := concat_ws(';', new.flag_reason, array_to_string(bad, ';'));
  end if;

  if new.ip_hash is not null and exists (
    select 1 from public.submissions s
    where s.ip_hash = new.ip_hash and s.ua_hash is not distinct from new.ua_hash
      and s.created_at > now() - interval '1 hour' and s.deleted_at is null
  ) then
    new.dup_suspect := true;
    new.flag_reason := concat_ws(';', new.flag_reason, 'possible_duplicate');
  end if;
  return new;
end $$;

create or replace function public.submissions_guard_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.id, old.created_at, old.q1, old.q2, old.q3, old.q4, old.q5, old.answers, old.survey_version)
     is distinct from
     (new.id, new.created_at, new.q1, new.q2, new.q3, new.q4, new.q5, new.answers, new.survey_version) then
    raise exception 'submission answers are immutable';
  end if;
  return new;
end $$;

-- ───────────── filter bersama (superset) ─────────────

create or replace function public._filtered(p_f jsonb) returns setof public.submissions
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
    and (p_f->>'version' is null or s.survey_version = (p_f->>'version')::int)
    and (p_f->>'utm_source'   is null or (p_f->>'utm_source'   = '__null__' and s.utm_source   is null) or s.utm_source   = p_f->>'utm_source')
    and (p_f->>'utm_medium'   is null or (p_f->>'utm_medium'   = '__null__' and s.utm_medium   is null) or s.utm_medium   = p_f->>'utm_medium')
    and (p_f->>'utm_campaign' is null or (p_f->>'utm_campaign' = '__null__' and s.utm_campaign is null) or s.utm_campaign = p_f->>'utm_campaign')
    and (p_f->>'utm_content'  is null or (p_f->>'utm_content'  = '__null__' and s.utm_content  is null) or s.utm_content  = p_f->>'utm_content')
    and (p_f->>'utm_term'     is null or (p_f->>'utm_term'     = '__null__' and s.utm_term     is null) or s.utm_term     = p_f->>'utm_term')
    and (p_f->>'ad' is null or (p_f->>'ad' = 'yes' and (s.utm_source is not null or s.click_id_type is not null)) or (p_f->>'ad' = 'no' and s.utm_source is null and s.click_id_type is null))
    and not exists (
      select 1 from jsonb_each_text(case when jsonb_typeof(p_f->'answers') = 'object' then p_f->'answers' else '{}'::jsonb end) a(k, v)
      where not (
        case when a.v = '__null__' then (s.answers -> a.k) is null or nullif(s.answers ->> a.k, '') is null
             else s.answers ->> a.k = a.v or (jsonb_typeof(s.answers -> a.k) = 'array' and jsonb_exists(s.answers -> a.k, a.v)) end))
    and (p_f->>'search' is null or position(lower(p_f->>'search') in lower(coalesce(s.q3, ''))) > 0
         or exists (select 1 from jsonb_each_text(s.answers) e where position(lower(p_f->>'search') in lower(e.value)) > 0))
    and (p_f->>'dur_min' is null or s.duration_ms >= (p_f->>'dur_min')::int)
    and (p_f->>'dur_max' is null or s.duration_ms <= (p_f->>'dur_max')::int)
$$;
revoke all on function public._filtered(jsonb) from public, anon, authenticated;

create or replace function public.admin_stats(p_f jsonb default '{}'::jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb; v_tz constant text := 'Asia/Jakarta'; f jsonb := coalesce(p_f, '{}'::jsonb);
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;
  with s as (select * from public._filtered(f)),
  qdefs as (
    select distinct on (z.k) z.k, z.t, z.ord from (
      select v.version, x.q->>'key' as k, x.q->>'type' as t, x.ord from public.survey_versions v, jsonb_array_elements(v.definition->'questions') with ordinality as x(q, ord)
    ) z order by z.k, z.version desc
  ),
  qvals as (
    select d.k, s.answers ->> d.k as v from qdefs d, s where d.t in ('single','scale') and nullif(s.answers ->> d.k, '') is not null
    union all
    select d.k, e as v from qdefs d, s, jsonb_array_elements_text(case when jsonb_typeof(s.answers -> d.k) = 'array' then s.answers -> d.k else '[]'::jsonb end) e where d.t = 'multi'
  ),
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

    'versions', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by k), '[]'::jsonb) from (select survey_version as k, count(*) as n from s group by 1) x)
  ) || jsonb_build_object(
    'questions', (select coalesce(jsonb_object_agg(d.k, jsonb_build_object(
        'type', d.t,
        'asked', (select count(*) from s join public.survey_versions sv on sv.version = s.survey_version where sv.definition->'questions' @> jsonb_build_array(jsonb_build_object('key', d.k))),
        'answered', (select count(*) from s where case when d.t = 'multi' then jsonb_typeof(s.answers -> d.k) = 'array' and jsonb_array_length(s.answers -> d.k) > 0 else nullif(btrim(s.answers ->> d.k), '') is not null end),
        'dist', case when d.t = 'text' then '[]'::jsonb else (select coalesce(jsonb_agg(jsonb_build_object('k', y.v, 'n', y.n) order by y.n desc, y.v), '[]'::jsonb) from (select v, count(*) as n from qvals q where q.k = d.k group by v) y) end)), '{}'::jsonb) from qdefs d),
    'text_filled', (select count(*) from s where exists (select 1 from qdefs d where d.t = 'text' and nullif(btrim(s.answers ->> d.k), '') is not null)),
    'ad_traffic', (select count(*) from s where utm_source is not null or click_id_type is not null),
    'utm_source',   (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(utm_source, '(tanpa utm_source)') as k, count(*) as n from s group by 1) x),
    'utm_medium',   (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(utm_medium, '(tanpa utm_medium)') as k, count(*) as n from s group by 1) x),
    'utm_campaign', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(utm_campaign, '(tanpa utm_campaign)') as k, count(*) as n from s group by 1 order by 2 desc limit 20) x),
    'utm_content',  (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(utm_content, '(tanpa utm_content)') as k, count(*) as n from s group by 1 order by 2 desc limit 20) x),
    'utm_term',     (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select coalesce(utm_term, '(tanpa utm_term)') as k, count(*) as n from s group by 1 order by 2 desc limit 20) x),
    'click_id',     (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by n desc, k), '[]'::jsonb) from (select click_id_type as k, count(*) as n from s where click_id_type is not null group by 1) x),
    'utm_combo',    (select coalesce(jsonb_agg(jsonb_build_object('source', a, 'medium', b, 'campaign', c, 'n', n) order by n desc), '[]'::jsonb) from (select utm_source as a, utm_medium as b, utm_campaign as c, count(*) as n from s where utm_source is not null or utm_medium is not null or utm_campaign is not null group by 1, 2, 3 order by 4 desc limit 30) x),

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



create or replace function public.admin_facets() returns jsonb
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
    'utm_source',   (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct utm_source as k from public.submissions where utm_source is not null) x),
    'utm_medium',   (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct utm_medium as k from public.submissions where utm_medium is not null) x),
    'utm_campaign', (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct utm_campaign as k from public.submissions where utm_campaign is not null) x),
    'utm_content',  (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct utm_content as k from public.submissions where utm_content is not null) x),
    'utm_term',     (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct utm_term as k from public.submissions where utm_term is not null) x),
    'language',     (select coalesce(jsonb_agg(k order by k), '[]'::jsonb) from (select distinct language as k from public.submissions where language is not null) x)
  ) into r;
  return r;
end $$;

create or replace function public.admin_list_core(p_f jsonb, p_sort text, p_dir text, p_limit integer, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare col text; dir text; lim integer; total bigint; rows jsonb;
begin
  col := case when p_sort = any (array['created_at','duration_ms','q1','q2','q5','device_type','os','browser','entry_route','src','country','region','dup_suspect','is_test','survey_version','utm_source','utm_medium','utm_campaign']) then p_sort else 'created_at' end;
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


-- ───────────── sesi: UTM + langkah dinamis ─────────────
drop function if exists public._sessions_filtered(jsonb);

create function public._sessions_filtered(p_f jsonb) returns table (
  session_id uuid, first_seen timestamptz, last_seen timestamptz, max_step smallint, last_step smallint, completed boolean, completed_at timestamptz,
  left_flag boolean, elapsed_ms integer, entry_route text, src text, device_type text, os text, browser text, country text, region text, language text, utm_source text, utm_medium text, utm_campaign text, utm_content text, utm_term text, click_id_type text, status text)
language sql stable security definer set search_path = '' as $$
  select * from (
    select s.session_id, s.first_seen, s.last_seen, s.max_step, s.last_step, s.completed, s.completed_at, s.left_flag, s.elapsed_ms,
           s.entry_route, s.src, s.device_type, s.os, s.browser, s.country, s.region, s.language, s.utm_source, s.utm_medium, s.utm_campaign, s.utm_content, s.utm_term, s.click_id_type,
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
      and (p_f->>'utm_source'   is null or (p_f->>'utm_source'   = '__null__' and s.utm_source   is null) or s.utm_source   = p_f->>'utm_source')
      and (p_f->>'utm_medium'   is null or (p_f->>'utm_medium'   = '__null__' and s.utm_medium   is null) or s.utm_medium   = p_f->>'utm_medium')
      and (p_f->>'utm_campaign' is null or (p_f->>'utm_campaign' = '__null__' and s.utm_campaign is null) or s.utm_campaign = p_f->>'utm_campaign')
      and (p_f->>'utm_content'  is null or (p_f->>'utm_content'  = '__null__' and s.utm_content  is null) or s.utm_content  = p_f->>'utm_content')
      and (p_f->>'utm_term'     is null or (p_f->>'utm_term'     = '__null__' and s.utm_term     is null) or s.utm_term     = p_f->>'utm_term')
      and (p_f->>'language'    is null or (p_f->>'language'    = '__null__' and s.language    is null) or s.language    = p_f->>'language')
  ) x
  where (p_f->>'sstatus' is null or x.status = p_f->>'sstatus')
$$;
revoke all on function public._sessions_filtered(jsonb) from public, anon, authenticated;

create or replace function public.track_session(p jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_sid uuid := (p->>'sid')::uuid;
  v_step smallint := nullif(p->>'step', '')::smallint;
  v_done boolean := coalesce((p->>'completed')::boolean, false);
begin
  insert into public.survey_sessions as s (session_id, max_step, last_step, completed, completed_at, left_flag, elapsed_ms,
      entry_route, src, device_type, os, browser, country, region, language, utm_source, utm_medium, utm_campaign, utm_content, utm_term, click_id_type)
  values (v_sid, coalesce(v_step, 0), v_step, v_done, case when v_done then now() end, coalesce((p->>'leave')::boolean, false), nullif(p->>'t_ms', '')::int,
      left(p->>'entry_route', 100), left(p->>'src', 100), left(p->>'device_type', 20), left(p->>'os', 60), left(p->>'browser', 60),
      left(p->>'country', 8), left(p->>'region', 100), left(p->>'language', 35),
      left(p->>'utm_source', 100), left(p->>'utm_medium', 100), left(p->>'utm_campaign', 150), left(p->>'utm_content', 150), left(p->>'utm_term', 150), left(p->>'click_id_type', 20))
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
    language     = coalesce(s.language, excluded.language),
    utm_source   = coalesce(s.utm_source, excluded.utm_source), utm_medium = coalesce(s.utm_medium, excluded.utm_medium),
    utm_campaign = coalesce(s.utm_campaign, excluded.utm_campaign), utm_content = coalesce(s.utm_content, excluded.utm_content),
    utm_term     = coalesce(s.utm_term, excluded.utm_term), click_id_type = coalesce(s.click_id_type, excluded.click_id_type);
end $$;

revoke all on function public.track_session(jsonb) from public, anon, authenticated;
grant execute on function public.track_session(jsonb) to service_role;

create or replace function public.admin_session_stats(p_f jsonb default '{}'::jsonb) returns jsonb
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
    'reach', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'n', n) order by k), '[]'::jsonb) from (select g as k, count(*) filter (where s.max_step >= g) as n from generate_series(1, greatest(1, coalesce((select max(max_step) from s), 1))) g, s group by g) x),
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
    'by_utm_source', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(utm_source, '(tanpa utm_source)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 20) x),
    'by_utm_medium', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(utm_medium, '(tanpa utm_medium)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 20) x),
    'by_utm_campaign', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(utm_campaign, '(tanpa utm_campaign)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 20) x),
    'by_utm_content', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(utm_content, '(tanpa utm_content)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 20) x),
    'by_utm_term', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(utm_term, '(tanpa utm_term)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 20) x),
    'by_entry', (select coalesce(jsonb_agg(jsonb_build_object('k', k, 'started', a, 'completed', c, 'abandoned', b) order by a desc, k), '[]'::jsonb)
               from (select coalesce(entry_route, '(tidak diketahui)') as k, count(*) as a, count(*) filter (where status = 'completed') as c, count(*) filter (where status = 'abandoned') as b from s group by 1 order by 2 desc limit 12) x)
  ) into r;
  return r;
end $$;

create or replace function public.admin_session_list_core(p_f jsonb, p_sort text, p_dir text, p_limit integer, p_offset integer) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare col text; dir text; lim integer; total bigint; rows jsonb;
begin
  col := case when p_sort = any (array['first_seen','last_seen','max_step','elapsed_ms','device_type','os','browser','src','entry_route','status','utm_source','utm_campaign']) then p_sort else 'first_seen' end;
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


-- ───────────── editor survei (khusus admin): validasi, simpan draft, terbitkan ─────────────
create function public.survey_validate(def jsonb) returns text
language plpgsql immutable set search_path = '' as $$
declare q jsonb; k text; t text; seen text[] := '{}'; reserved text[] := array['id','created_at','survey_version','answers','entry_route','src','referrer_host','device_type','device_model','os','os_ver','browser','browser_ver','screen_w','screen_h','viewport_w','viewport_h','dpr','language','tz','net_type','touch','country','region','duration_ms','dup_suspect','flag_reason','is_test','deleted_at','schema_version','utm_source','utm_medium','utm_campaign','utm_content','utm_term','click_id_type','q3_skipped','sheet_synced_at','status','version'];
        n int := 0; o jsonb; ov text[]; ref text; i int := 0;
begin
  if jsonb_typeof(def) <> 'object' or jsonb_typeof(def->'questions') <> 'array' then return 'definisi harus berisi daftar "questions"'; end if;
  if jsonb_array_length(def->'questions') = 0 then return 'minimal 1 pertanyaan'; end if;
  if jsonb_array_length(def->'questions') > 50 then return 'maksimal 50 pertanyaan'; end if;
  for q in select * from jsonb_array_elements(def->'questions') loop
    i := i + 1; k := q->>'key'; t := q->>'type';
    if k is null or k !~ '^[a-z][a-z0-9_]{0,30}$' then return 'pertanyaan ' || i || ': key harus huruf kecil/angka/underscore, diawali huruf, maks. 31 karakter'; end if;
    if k = any (reserved) then return 'pertanyaan ' || i || ': key "' || k || '" dipakai sistem, pilih nama lain'; end if;
    if k = any (seen) then return 'key ganda: ' || k; end if;
    if t is null or t not in ('single','multi','scale','text') then return 'pertanyaan ' || k || ': jenis harus single, multi, scale, atau text'; end if;
    if coalesce(btrim(q->>'text'), '') = '' then return 'pertanyaan ' || k || ': teks pertanyaan kosong'; end if;
    if length(q->>'text') > 500 then return 'pertanyaan ' || k || ': teks terlalu panjang (maks. 500)'; end if;
    if t in ('single','multi','scale') then
      if jsonb_typeof(q->'options') <> 'array' or jsonb_array_length(q->'options') < 2 then return 'pertanyaan ' || k || ': minimal 2 pilihan'; end if;
      if jsonb_array_length(q->'options') > 30 then return 'pertanyaan ' || k || ': maksimal 30 pilihan'; end if;
      ov := '{}';
      for o in select * from jsonb_array_elements(q->'options') loop
        if jsonb_typeof(o) <> 'object' or coalesce(btrim(o->>'value'), '') = '' or coalesce(btrim(o->>'label'), '') = '' then return 'pertanyaan ' || k || ': setiap pilihan butuh value dan label'; end if;
        if length(o->>'value') > 200 or length(o->>'label') > 200 then return 'pertanyaan ' || k || ': pilihan terlalu panjang'; end if;
        if (o->>'value') = any (ov) then return 'pertanyaan ' || k || ': pilihan ganda "' || (o->>'value') || '"'; end if;
        ov := ov || (o->>'value');
      end loop;
    end if;
    if jsonb_exists(q, 'showIf') then
      ref := q->'showIf'->>'q';
      if ref is null or not (ref = any (seen)) then return 'pertanyaan ' || k || ': syarat tampil harus merujuk pertanyaan SEBELUMNYA'; end if;
      if not (jsonb_exists(q->'showIf', 'eq') or jsonb_exists(q->'showIf', 'in') or jsonb_exists(q->'showIf', 'ne')) then return 'pertanyaan ' || k || ': syarat tampil butuh eq / in / ne'; end if;
    end if;
    seen := seen || k;
  end loop;
  return null;
end $$;
revoke all on function public.survey_validate(jsonb) from public, anon;
grant execute on function public.survey_validate(jsonb) to authenticated, service_role;

-- simpan draft baru atau perbarui draft yang ada. Mengembalikan nomor versi.
create function public.admin_survey_save(p_def jsonb, p_note text default null, p_version integer default null) returns integer
language plpgsql security definer set search_path = '' as $$
declare v integer; err text; who text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if public.admin_role() is distinct from 'admin' then raise exception 'not authorized'; end if;
  err := public.survey_validate(p_def); if err is not null then raise exception 'definisi tidak valid: %', err; end if;
  if p_version is not null then
    update public.survey_versions set definition = p_def, note = coalesce(p_note, note) where version = p_version and status = 'draft' returning version into v;
    if v is null then raise exception 'hanya draft yang bisa diubah'; end if;
  else
    select coalesce(max(version), 0) + 1 into v from public.survey_versions;
    insert into public.survey_versions (version, definition, status, note, created_by) values (v, p_def, 'draft', p_note, who);
  end if;
  insert into public.audit_log (actor_email, action, target, meta) values (who, 'survey_save_draft', v::text, jsonb_build_object('note', p_note));
  return v;
end $$;
revoke all on function public.admin_survey_save(jsonb, text, integer) from public, anon;
grant execute on function public.admin_survey_save(jsonb, text, integer) to authenticated;

-- terbitkan draft (atau kembalikan versi lama: p_version bisa berstatus archived). Versi live sebelumnya → archived.
create function public.admin_survey_publish(p_version integer) returns integer
language plpgsql security definer set search_path = '' as $$
declare err text; d jsonb; who text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if public.admin_role() is distinct from 'admin' then raise exception 'not authorized'; end if;
  select definition into d from public.survey_versions where version = p_version and status in ('draft','archived');
  if d is null then raise exception 'versi tidak ditemukan atau sudah live'; end if;
  err := public.survey_validate(d); if err is not null then raise exception 'definisi tidak valid: %', err; end if;
  update public.survey_versions set status = 'archived' where status = 'live';
  update public.survey_versions set status = 'live', published_at = now() where version = p_version;
  insert into public.audit_log (actor_email, action, target, meta) values (who, 'survey_publish', p_version::text, '{}'::jsonb);
  return p_version;
end $$;
revoke all on function public.admin_survey_publish(integer) from public, anon;
grant execute on function public.admin_survey_publish(integer) to authenticated;

create function public.admin_survey_discard(p_version integer) returns void
language plpgsql security definer set search_path = '' as $$
declare who text := lower(coalesce(auth.jwt() ->> 'email', ''));
begin
  if public.admin_role() is distinct from 'admin' then raise exception 'not authorized'; end if;
  delete from public.survey_versions where version = p_version and status = 'draft'
    and not exists (select 1 from public.submissions s where s.survey_version = p_version);
  insert into public.audit_log (actor_email, action, target, meta) values (who, 'survey_discard_draft', p_version::text, '{}'::jsonb);
end $$;
revoke all on function public.admin_survey_discard(integer) from public, anon;
grant execute on function public.admin_survey_discard(integer) to authenticated;

-- 0001 core schema: Ruang Aman · Benang Merah survey
-- Prinsip: data TIDAK PERNAH ditolak karena perubahan teks pilihan (soft-validate + flag),
-- jawaban tidak bisa diubah setelah masuk, publik (anon) punya NOL akses langsung.

-- ───────────────────────── reference: opsi jawaban sah ─────────────────────────
create table public.survey_options (
  question   text not null check (question in ('q1','q2','q4','q5')),
  option     text not null check (char_length(option) between 1 and 200),
  sort_order int  not null default 0,
  active     boolean not null default true,
  primary key (question, option)
);

insert into public.survey_options (question, option, sort_order) values
  ('q1','Ada',1),('q1','Tidak ada',2),('q1','Tidak tahu',3),
  ('q2','Sangat sulit',1),('q2','Sulit',2),('q2','Biasa saja',3),('q2','Mudah',4),('q2','Sangat mudah',5),
  ('q4','SAPA 129 (KemenPPPA)',1),('q4','UPTD PPA di daerahku',2),('q4','Polisi (110) / Unit PPA',3),
  ('q4','Layanan darurat (112)',4),('q4','Puskesmas / rumah sakit',5),('q4','Lembaga bantuan hukum',6),
  ('q4','Tidak ada yang aku ketahui',7),
  ('q5','Ya, aku sendiri',1),('q5','Ya, orang yang aku kenal',2),('q5','Tidak',3),('q5','Lebih memilih tidak menjawab',4);

create table public.app_config (
  key   text primary key,
  value jsonb not null
);
insert into public.app_config (key, value) values ('require_mfa', 'true'::jsonb);

-- ───────────────────────── submissions ─────────────────────────
create table public.submissions (
  id              uuid primary key,                       -- dibuat di browser → idempoten
  created_at      timestamptz not null default now(),
  schema_version  smallint not null default 1,

  q1              text not null check (char_length(q1) between 1 and 200),
  q2              text check (q2 is null or char_length(q2) between 1 and 200),
  q3              text check (q3 is null or char_length(q3) <= 2000),
  q3_skipped      boolean not null default false,
  q4              text[] not null default '{}' check (cardinality(q4) <= 20),
  q5              text check (q5 is null or char_length(q5) between 1 and 200),

  -- tracking teknis (tanpa izin perangkat, tanpa ID persisten)
  entry_route     text check (char_length(entry_route) <= 100),
  src             text check (char_length(src) <= 100),
  referrer_host   text check (char_length(referrer_host) <= 255),
  device_type     text check (device_type is null or device_type in ('mobile','tablet','desktop','other')),
  os              text check (char_length(os) <= 60),
  os_ver          text check (char_length(os_ver) <= 40),
  browser         text check (char_length(browser) <= 60),
  browser_ver     text check (char_length(browser_ver) <= 40),
  screen_w        integer check (screen_w is null or screen_w between 0 and 20000),
  screen_h        integer check (screen_h is null or screen_h between 0 and 20000),
  viewport_w      integer check (viewport_w is null or viewport_w between 0 and 20000),
  viewport_h      integer check (viewport_h is null or viewport_h between 0 and 20000),
  dpr             numeric(5,2) check (dpr is null or dpr between 0 and 20),
  language        text check (char_length(language) <= 35),
  tz              text check (char_length(tz) <= 64),
  net_type        text check (char_length(net_type) <= 20),
  touch           boolean,
  country         text check (char_length(country) <= 8),
  region          text check (char_length(region) <= 100),
  ua              text check (char_length(ua) <= 400),
  duration_ms     integer check (duration_ms is null or duration_ms between 0 and 86400000),
  step_ms         jsonb,

  -- kualitas data
  ip_hash         text,                                   -- HMAC(IP, garam harian); IP mentah TIDAK disimpan
  ua_hash         text,
  dup_suspect     boolean not null default false,
  flag_reason     text,
  is_test         boolean not null default false,
  deleted_at      timestamptz,
  sheet_synced_at timestamptz
);

create index submissions_created_at_idx   on public.submissions (created_at desc);
create index submissions_unsynced_idx     on public.submissions (created_at) where sheet_synced_at is null;
create index submissions_ip_idx           on public.submissions (ip_hash, created_at) where ip_hash is not null;
create index submissions_live_idx         on public.submissions (created_at desc) where deleted_at is null;

-- soft-validate + dup detection (TIDAK pernah menolak karena teks pilihan berubah)
create function public.submissions_before_insert() returns trigger
language plpgsql set search_path = '' as $$
declare bad text := '';
begin
  new.q3 := nullif(btrim(new.q3), '');
  new.q3_skipped := (new.q3 is null);

  if not exists (select 1 from public.survey_options o where o.question = 'q1' and o.option = new.q1) then
    bad := bad || 'q1,';
  end if;
  if new.q2 is not null and not exists (select 1 from public.survey_options o where o.question = 'q2' and o.option = new.q2) then
    bad := bad || 'q2,';
  end if;
  if new.q5 is not null and not exists (select 1 from public.survey_options o where o.question = 'q5' and o.option = new.q5) then
    bad := bad || 'q5,';
  end if;
  if exists (
    select 1 from unnest(new.q4) as a(opt)
    where not exists (select 1 from public.survey_options o where o.question = 'q4' and o.option = a.opt)
  ) then
    bad := bad || 'q4,';
  end if;
  if bad <> '' then
    new.flag_reason := concat_ws(';', new.flag_reason, 'unknown_option:' || rtrim(bad, ','));
  end if;

  if new.ip_hash is not null and exists (
    select 1 from public.submissions s
    where s.ip_hash = new.ip_hash
      and s.ua_hash is not distinct from new.ua_hash
      and s.created_at > now() - interval '1 hour'
      and s.deleted_at is null
  ) then
    new.dup_suspect := true;
    new.flag_reason := concat_ws(';', new.flag_reason, 'possible_duplicate');
  end if;
  return new;
end $$;

create trigger submissions_bi before insert on public.submissions
  for each row execute function public.submissions_before_insert();

-- jawaban tidak bisa diubah setelah masuk (admin hanya boleh flag/test/soft-delete)
create function public.submissions_guard_update() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (old.id, old.created_at, old.q1, old.q2, old.q3, old.q3_skipped, old.q4, old.q5)
     is distinct from
     (new.id, new.created_at, new.q1, new.q2, new.q3, new.q3_skipped, new.q4, new.q5) then
    raise exception 'submission answers are immutable';
  end if;
  return new;
end $$;

create trigger submissions_bu before update on public.submissions
  for each row execute function public.submissions_guard_update();

-- ───────────────────────── outbox sinkron Google Sheets ─────────────────────────
create table public.sheet_outbox (
  submission_id   uuid primary key references public.submissions(id) on delete cascade,
  attempts        integer not null default 0,
  last_error      text,
  next_attempt_at timestamptz not null default now(),
  created_at      timestamptz not null default now(),
  done_at         timestamptz
);
create index sheet_outbox_pending_idx on public.sheet_outbox (next_attempt_at) where done_at is null;

create function public.submissions_enqueue_sheet() returns trigger
language plpgsql set search_path = '' as $$
begin
  insert into public.sheet_outbox (submission_id) values (new.id) on conflict do nothing;
  return new;
end $$;

create trigger submissions_ai after insert on public.submissions
  for each row execute function public.submissions_enqueue_sheet();

-- ───────────────────────── events (corong, TANPA isi jawaban) ─────────────────────────
create table public.events (
  id          bigint generated always as identity primary key,
  created_at  timestamptz not null default now(),
  session_id  uuid not null,                              -- acak, hanya di memori tab
  step        smallint check (step between 0 and 6),
  type        text not null check (type in ('view','leave','submit_ok','submit_fail')),
  entry_route text check (char_length(entry_route) <= 100),
  t_ms        integer check (t_ms is null or t_ms between 0 and 86400000)
);
create index events_created_at_idx on public.events (created_at desc);
create index events_session_idx    on public.events (session_id);

-- ───────────────────────── admin ─────────────────────────
create table public.admin_users (
  email      text primary key check (email = lower(email)),
  role       text not null check (role in ('admin','viewer')),
  created_at timestamptz not null default now()
);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  at          timestamptz not null default now(),
  actor_email text,
  action      text not null,
  target      text,
  meta        jsonb not null default '{}'::jsonb
);
create index audit_log_at_idx on public.audit_log (at desc);

create table public.error_log (
  id      bigint generated always as identity primary key,
  at      timestamptz not null default now(),
  source  text not null,
  message text not null,
  detail  jsonb
);
create index error_log_at_idx on public.error_log (at desc);

create table public.rate_limit (
  key    text not null,
  bucket timestamptz not null,
  count  integer not null default 0,
  primary key (key, bucket)
);

-- ───────────────────────── fungsi otorisasi ─────────────────────────
-- Admin wajib terdaftar di admin_users DAN (jika require_mfa) sesi MFA (aal2).
create function public.admin_role() returns text
language sql stable security definer set search_path = '' as $$
  select a.role from public.admin_users a
  where a.email = lower(coalesce(auth.jwt() ->> 'email', ''))
    and (
      not coalesce((select (c.value)::boolean from public.app_config c where c.key = 'require_mfa'), true)
      or (auth.jwt() ->> 'aal') = 'aal2'
    )
  limit 1
$$;

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.admin_role() = 'admin'
$$;

create function public.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select public.admin_role() is not null
$$;

create function public.log_audit(p_action text, p_target text default null, p_meta jsonb default '{}'::jsonb)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if public.admin_role() is null then raise exception 'not authorized'; end if;
  insert into public.audit_log (actor_email, action, target, meta)
  values (lower(auth.jwt() ->> 'email'), p_action, p_target, coalesce(p_meta, '{}'::jsonb));
end $$;

create function public.rate_limit_hit(p_key text, p_window_seconds integer, p_max integer)
returns boolean language plpgsql security definer set search_path = '' as $$
declare b timestamptz; c integer;
begin
  b := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  insert into public.rate_limit as r (key, bucket, count) values (p_key, b, 1)
  on conflict (key, bucket) do update set count = r.count + 1
  returning r.count into c;
  return c <= p_max;                                      -- true = boleh lanjut
end $$;

-- ───────────────────────── RLS + hak akses ─────────────────────────
alter table public.survey_options enable row level security;
alter table public.app_config     enable row level security;
alter table public.submissions    enable row level security;
alter table public.sheet_outbox   enable row level security;
alter table public.events         enable row level security;
alter table public.admin_users    enable row level security;
alter table public.audit_log      enable row level security;
alter table public.error_log      enable row level security;
alter table public.rate_limit     enable row level security;

-- cabut semua hak default; beri hanya yang perlu
revoke all on all tables    in schema public from anon, authenticated;
revoke all on all sequences in schema public from anon, authenticated;
revoke all on all functions in schema public from public, anon, authenticated;
alter default privileges for role postgres in schema public revoke all on tables    from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on sequences from anon, authenticated;
alter default privileges for role postgres in schema public revoke all on functions from public, anon, authenticated;

grant select on public.submissions, public.events, public.sheet_outbox, public.survey_options,
                public.app_config, public.admin_users, public.audit_log, public.error_log
  to authenticated;
-- admin hanya boleh mengubah penanda, bukan jawaban
grant update (is_test, deleted_at, flag_reason, dup_suspect) on public.submissions to authenticated;

grant execute on function public.admin_role(), public.is_admin(), public.is_staff() to authenticated;
grant execute on function public.log_audit(text, text, jsonb) to authenticated;
grant execute on function public.rate_limit_hit(text, integer, integer) to service_role;

create policy submissions_select on public.submissions for select to authenticated using (public.is_staff());
create policy submissions_update on public.submissions for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy events_select      on public.events      for select to authenticated using (public.is_staff());
create policy outbox_select      on public.sheet_outbox for select to authenticated using (public.is_staff());
create policy options_select     on public.survey_options for select to authenticated using (public.is_staff());
create policy config_select      on public.app_config  for select to authenticated using (public.is_staff());
create policy admins_select      on public.admin_users for select to authenticated
  using (email = lower(coalesce(auth.jwt() ->> 'email', '')) or public.is_admin());
create policy audit_select       on public.audit_log   for select to authenticated using (public.is_admin());
create policy errors_select      on public.error_log   for select to authenticated using (public.is_admin());
-- rate_limit: tanpa policy → hanya service_role (bypass RLS)

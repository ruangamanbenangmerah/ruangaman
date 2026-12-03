-- 0002: model perangkat (dari Client Hints yang tersedia tanpa izin pengguna)
alter table public.submissions
  add column device_model text check (char_length(device_model) <= 80);

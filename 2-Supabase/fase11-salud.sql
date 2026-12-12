-- JPR Coach · fase 11: salud en iPhone y Android (arregla columnas que faltaban)
-- Supabase > SQL Editor > New query > pegar todo > Run. Se puede ejecutar más de una vez.
-- Requiere fase6.sql ya ejecutado (health_links / health_daily).

-- La función health-ingest ya intentaba guardar shortcut_v y el historial en
-- health_raw, pero esas columnas/tabla no existían: el último envío no se
-- actualizaba nunca. Esto lo crea y añade plataforma y origen del envío.
alter table public.health_links add column if not exists platform   text;
alter table public.health_links add column if not exists source     text;
alter table public.health_links add column if not exists shortcut_v integer;

-- Historial de envíos crudos (la función borra lo de más de 14 días)
create table if not exists public.health_raw (
  id        bigint generated always as identity primary key,
  client_id uuid not null references public.profiles(id) on delete cascade,
  at        timestamptz not null default now(),
  payload   jsonb,
  parsed    jsonb
);
create index if not exists health_raw_client_at on public.health_raw (client_id, at desc);
create index if not exists health_raw_at on public.health_raw (at);

alter table public.health_raw enable row level security;
drop policy if exists "health_raw ver" on public.health_raw;
create policy "health_raw ver" on public.health_raw
  for select using (client_id = auth.uid() or public.jpr_is_coach());
-- Sin políticas de escritura: solo escribe la función health-ingest (clave de servidor).

-- El cliente sigue sin poder tocar las columnas que rellena la función
revoke update on public.health_links from authenticated;
grant update (metrics) on public.health_links to authenticated;

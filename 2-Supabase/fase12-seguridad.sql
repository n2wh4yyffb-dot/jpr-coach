-- JPR Coach · fase 12: endurecer permisos (revisado el 2026-12-12)
-- Supabase > SQL Editor > New query > pegar todo > Run.
-- Se puede ejecutar más de una vez. No borra datos ni cambia políticas de acceso
-- entre clientes: retira permisos que la app no necesita.

begin;

-- 1) Sin sesión (anon) no hace falta tocar ninguna tabla: la app entra con
--    usuario autenticado y las Edge Functions usan la clave de servidor.
revoke all privileges on all tables in schema public from anon;

-- 2) Permisos peligrosos que RLS no cubre (TRUNCATE) o que la app no usa.
revoke truncate, references, trigger
  on all tables in schema public
  from authenticated;

-- 3) Tablas que solo escribe el servidor.
revoke all privileges on public.translations from authenticated;
revoke insert, update, delete on public.health_raw from authenticated;
revoke insert, update on public.health_daily from authenticated;
revoke insert, update, delete on public.health_reminders from authenticated;
revoke update on public.payments from authenticated;
revoke delete on public.intake_forms from authenticated;

-- 4) Las funciones de disparador no deben poder llamarse como RPC.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.protect_billing_fields() from public, anon, authenticated;
revoke execute on function public.protect_message_fields() from public, anon, authenticated;
revoke execute on function public.protect_profile_fields() from public, anon, authenticated;
revoke execute on function public.touch_updated_at() from public, anon, authenticated;

-- 5) Ruta de búsqueda explícita en funciones con privilegios del propietario.
alter function public.is_active() set search_path = pg_catalog, public;
alter function public.is_coach() set search_path = pg_catalog, public;
alter function public.jpr_is_coach() set search_path = pg_catalog, public;
alter function public.my_settings() set search_path = pg_catalog, public;
alter function public.handle_new_user() set search_path = pg_catalog, public;
alter function public.protect_billing_fields() set search_path = pg_catalog, public;
alter function public.protect_message_fields() set search_path = pg_catalog, public;
alter function public.protect_profile_fields() set search_path = pg_catalog, public;

-- 6) Política duplicada de health_raw (la otra ya cubre dueño y coach).
drop policy if exists "health_raw ver (coach)" on public.health_raw;

-- 7) Que las tablas futuras no nazcan con permisos de más.
alter default privileges in schema public
  revoke all privileges on tables from anon;
alter default privileges in schema public
  revoke truncate, references, trigger on tables from authenticated;

commit;

-- JPR Coach · fase 13: cliente pausado no escribe datos (decidido 2026-12-12)
-- Supabase > SQL Editor > New query > pegar todo > Run.
-- Antes is_active() era true para cualquier estado distinto de 'pending',
-- así que un cliente en pausa podía seguir registrando medidas, fotos,
-- entrenos, comidas, salud y mensajes. Ahora solo 'active' (o el coach).

create or replace function public.is_active()
returns boolean
language sql
stable security definer
set search_path = pg_catalog, public
as $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and (role = 'coach' or status = 'active')
  );
$function$;

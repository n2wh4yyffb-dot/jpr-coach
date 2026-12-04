-- Fase 8: editar mensajes propios en el chat
-- Supabase > SQL Editor > New query > pega esto > Run (se puede ejecutar más de una vez)

alter table public.messages add column if not exists edited_at timestamptz;

-- Cada uno puede editar solo los mensajes que ha enviado él
drop policy if exists "messages_sender_edit" on public.messages;
create policy "messages_sender_edit" on public.messages
  for update to authenticated
  using (sender_id = auth.uid())
  with check (sender_id = auth.uid());

-- Que los cambios (ediciones y "leído") lleguen en directo a la otra persona
alter table public.messages replica identity full;

-- Había un trigger (protect_message) que siempre devolvía el texto original al editar.
-- Ahora solo lo protege si quien edita no es quien envió el mensaje.
create or replace function public.protect_message_fields() returns trigger
language plpgsql security definer set search_path to 'public' as $$
begin
  if auth.uid() is not null then
    if auth.uid() is distinct from old.sender_id then
      new.body := old.body;
      new.edited_at := old.edited_at;
    end if;
    new.sender_id := old.sender_id;
    new.client_id := old.client_id;
    new.created_at := old.created_at;
  end if;
  return new;
end $$;

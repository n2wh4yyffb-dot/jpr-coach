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

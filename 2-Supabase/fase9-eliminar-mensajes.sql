-- Fase 9: eliminar mensajes propios en el chat
-- Supabase > SQL Editor > New query > pega esto > Run (se puede ejecutar más de una vez)

-- Cada uno puede eliminar solo los mensajes que ha enviado él
drop policy if exists "messages_sender_delete" on public.messages;
create policy "messages_sender_delete" on public.messages
  for delete to authenticated
  using (sender_id = auth.uid());

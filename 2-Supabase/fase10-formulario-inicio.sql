-- Fase 10: formulario de inicio (valoración) que el cliente rellena desde la app
-- Supabase > SQL Editor > New query > pega esto > Run

create table if not exists public.intake_forms (
  client_id uuid primary key references public.profiles(id) on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  step int not null default 0,
  status text not null default 'draft' check (status in ('draft', 'submitted')),
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.intake_forms enable row level security;

-- El cliente ve y rellena el suyo; el coach ve todos y puede volver a pedirlo
create policy "intake: ver" on public.intake_forms for select to authenticated
  using (client_id = auth.uid() or public.is_coach());
create policy "intake: crear" on public.intake_forms for insert to authenticated
  with check (client_id = auth.uid());
create policy "intake: editar" on public.intake_forms for update to authenticated
  using (client_id = auth.uid() or public.is_coach())
  with check (client_id = auth.uid() or public.is_coach());

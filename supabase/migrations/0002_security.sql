-- Access rules. Customers only ever see their own rows; the owner can read everything.

create or replace function public.is_owner() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from profiles where id = auth.uid() and role = 'owner')
$$;

create or replace function public.handle_new_user() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  insert into profiles (id, email, company)
  values (new.id, coalesce(new.email, ''), nullif(new.raw_user_meta_data->>'company', ''))
  on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

do $$
declare t text;
begin
  foreach t in array array['plan_limits','profiles','uploads','upload_rows','incidents','orders',
    'analyses','scorecards','findings','drafts','digests','jobs','ai_runs','workflow_errors',
    'prompts','model_prices','app_settings']
  loop
    if to_regclass('public.' || t) is not null then
      execute format('alter table public.%I enable row level security', t);
      execute format('revoke all on public.%I from anon, authenticated', t);
    end if;
  end loop;
end $$;

grant select on public.plan_limits to anon, authenticated;
create policy plans_read on public.plan_limits for select using (true);

grant select on public.profiles, public.uploads, public.upload_rows, public.incidents, public.orders,
  public.analyses, public.scorecards, public.findings, public.drafts, public.digests, public.jobs,
  public.ai_runs, public.workflow_errors, public.app_settings, public.prompts to authenticated;

do $$
declare t text;
begin
  foreach t in array array['uploads','upload_rows','incidents','orders','analyses','scorecards',
    'findings','drafts','digests','jobs','ai_runs','workflow_errors']
  loop
    execute format('create policy %I on public.%I for select to authenticated using (user_id = auth.uid() or public.is_owner())', t || '_read', t);
  end loop;
end $$;

create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_owner());
create policy settings_read on public.app_settings for select to authenticated using (public.is_owner());
create policy prompts_read on public.prompts for select to authenticated using (public.is_owner());

-- The few direct writes a customer may make, limited to specific columns.
grant update (company, monitoring_enabled, onboarded_at) on public.profiles to authenticated;
create policy profiles_update on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

grant insert (id, user_id, kind, filename, file_path, is_sample) on public.uploads to authenticated;
create policy uploads_insert on public.uploads for insert to authenticated
  with check (user_id = auth.uid() and file_path like auth.uid()::text || '/%');

grant update (category, review_status, needs_review) on public.incidents to authenticated;
create policy incidents_update on public.incidents for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

grant update (status, action_note, updated_at) on public.findings to authenticated;
create policy findings_update on public.findings for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Private file bucket: each customer can only touch files under their own user id.
insert into storage.buckets (id, name, public, file_size_limit)
values ('uploads', 'uploads', false, 4194304)
on conflict (id) do nothing;

create policy "uploads own read" on storage.objects for select to authenticated
  using (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "uploads own write" on storage.objects for insert to authenticated
  with check (bucket_id = 'uploads' and (storage.foldername(name))[1] = auth.uid()::text);

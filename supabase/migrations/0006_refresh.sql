-- Lets a customer recompute their own scorecards after reviewing records.
create or replace function public.refresh_insights() returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  perform engine.compute(auth.uid());
end $$;
revoke all on function public.refresh_insights() from public, anon;
grant execute on function public.refresh_insights() to authenticated;

-- Functions the website may call as a signed-in user. Each one checks auth.uid().

create or replace function public.category_label(c text) returns text language sql immutable as $$
  select case c
    when 'size_fit' then 'size or fit mismatch'
    when 'not_as_described' then 'not as described'
    when 'defect_quality' then 'defect or quality'
    when 'damaged_delivery' then 'damaged in delivery'
    when 'wrong_missing' then 'wrong or missing item'
    when 'delivery_delay' then 'delay or failed delivery'
    when 'change_of_mind' then 'change of mind'
    when 'unusual_activity' then 'unusual activity'
    else 'unknown or conflicting'
  end
$$;

create or replace function public.records_used(uid uuid) returns int
language sql stable security definer set search_path = public as $$
  select count(*)::int from incidents where user_id = uid and created_at >= date_trunc('month', now())
$$;

create or replace function public.usage_summary() returns jsonb
language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'plan', p.plan, 'label', l.label, 'limit', l.monthly_records,
    'used', records_used(p.id), 'price', l.price_usd,
    'resets', (date_trunc('month', now()) + interval '1 month')::date)
  from profiles p join plan_limits l on l.plan = p.plan
  where p.id = auth.uid()
$$;

-- Test-mode checkout: switches the plan in the database. No money moves.
create or replace function public.change_plan(new_plan text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if not exists (select 1 from plan_limits where plan = new_plan) then raise exception 'Unknown plan'; end if;
  update profiles set plan = new_plan where id = auth.uid();
end $$;

create or replace function public.log_failure(p_source text, p_message text, p_upload uuid default null) returns void
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first'; end if;
  if p_upload is not null then
    if not exists (select 1 from uploads where id = p_upload and user_id = auth.uid()) then
      raise exception 'Upload not found';
    end if;
    update uploads set status = 'failed', error = left(p_message, 500), updated_at = now() where id = p_upload;
  end if;
  insert into workflow_errors (user_id, upload_id, source, message)
  values (auth.uid(), p_upload, left(p_source, 80), left(p_message, 500));
end $$;

create or replace function public.decide_draft(p_draft uuid, p_decision text, p_message text, p_note text default null)
returns void language plpgsql security definer set search_path = public as $$
declare f uuid;
begin
  if p_decision not in ('approved','rejected','pending') then raise exception 'Unknown decision'; end if;
  update drafts set
    status = p_decision,
    edited_message = case when p_message is distinct from message then left(p_message, 4000) end,
    decision_note = nullif(left(coalesce(p_note, ''), 500), ''),
    decided_at = case when p_decision = 'pending' then null else now() end
  where id = p_draft and user_id = auth.uid() and status = 'pending'
  returning finding_id into f;
  if f is null then raise exception 'This draft was not found or has already been decided'; end if;
end $$;

create or replace function public.dashboard_data() returns jsonb
language sql stable security invoker set search_path = public as $$
  with mine as (select * from incidents where user_id = auth.uid()),
  ord as (select count(distinct order_id) as n from orders where user_id = auth.uid()),
  returned as (
    select count(distinct m.order_id) as n from mine m
    where exists (select 1 from orders o where o.user_id = auth.uid() and o.order_id = m.order_id)
  )
  select jsonb_build_object(
    'totals', (select jsonb_build_object(
        'incidents', count(*), 'refunds', coalesce(sum(refund_amount), 0),
        'review', count(*) filter (where needs_review and review_status = 'pending'),
        'unclassified', count(*) filter (where category is null),
        'suspicious', count(*) filter (where suspicious_input)) from mine),
    'orders', (select n from ord),
    'returned_orders', (select n from returned),
    'categories', coalesce((select jsonb_agg(x order by x.count desc) from (
        select category, category_label(category) as label, count(*)::int as count,
          coalesce(sum(refund_amount), 0) as refunds
        from mine where category is not null group by category) x), '[]'),
    'months', coalesce((select jsonb_agg(x order by x.month) from (
        select to_char(date_trunc('month', coalesce(incident_date, created_at::date)), 'YYYY-MM') as month,
          count(*)::int as count, coalesce(sum(refund_amount), 0) as refunds
        from mine group by 1 order by 1 desc limit 12) x), '[]'),
    'skus', coalesce((select jsonb_agg(x order by x.count desc) from (
        select sku, max(product) as product, count(*)::int as count, coalesce(sum(refund_amount), 0) as refunds
        from mine where sku is not null group by sku order by count(*) desc limit 8) x), '[]'),
    'findings_open', (select count(*) from findings where user_id = auth.uid() and status in ('open','investigating')),
    'drafts_pending', (select count(*) from drafts where user_id = auth.uid() and status = 'pending')
  )
$$;

create or replace function public.set_setting(p_key text, p_value jsonb) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_owner() then raise exception 'Owner only'; end if;
  if p_key not in ('model','usd_pkr','fixed_costs_usd','reference_price','failure_drill',
    'manual_minutes_per_record','hourly_cost_usd') then
    raise exception 'Unknown setting';
  end if;
  update app_settings set value = p_value where key = p_key;
end $$;

create or replace function public.admin_overview() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ref jsonb;
begin
  if not is_owner() then raise exception 'Owner only'; end if;
  select value into ref from app_settings where key = 'reference_price';
  return jsonb_build_object(
    'customers', coalesce((select jsonb_agg(x order by x.created_at desc) from (
      select p.id, p.email, p.company, p.plan, p.role, p.created_at,
        records_used(p.id) as records_this_month,
        (select count(*) from uploads u where u.user_id = p.id) as uploads,
        coalesce(sum(r.input_tokens + r.output_tokens), 0) as tokens,
        coalesce(sum(r.cost_usd), 0) as cost_usd,
        coalesce(sum(r.input_tokens * (ref->>'input_per_m')::numeric / 1e6
          + r.output_tokens * (ref->>'output_per_m')::numeric / 1e6), 0) as reference_cost_usd,
        (select count(*) from workflow_errors e where e.user_id = p.id) as failures
      from profiles p left join ai_runs r on r.user_id = p.id
      group by p.id) x), '[]'),
    'errors', coalesce((select jsonb_agg(x order by x.created_at desc) from (
      select e.created_at, e.source, e.node, e.message, e.execution_id, p.email
      from workflow_errors e left join profiles p on p.id = e.user_id
      order by e.created_at desc limit 50) x), '[]'),
    'failed_jobs', (select count(*) from jobs where status = 'failed'),
    'running_jobs', (select count(*) from jobs where status = 'running')
  );
end $$;

create or replace function public.economics() returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare ref jsonb; rin numeric; rout numeric;
begin
  if not is_owner() then raise exception 'Owner only'; end if;
  select value into ref from app_settings where key = 'reference_price';
  rin := (ref->>'input_per_m')::numeric; rout := (ref->>'output_per_m')::numeric;
  return jsonb_build_object(
    'usd_pkr', (select value from app_settings where key = 'usd_pkr'),
    'fixed_costs_usd', (select value from app_settings where key = 'fixed_costs_usd'),
    'reference_price', ref,
    'manual_minutes_per_record', (select value from app_settings where key = 'manual_minutes_per_record'),
    'hourly_cost_usd', (select value from app_settings where key = 'hourly_cost_usd'),
    'price_usd', (select price_usd from plan_limits where plan = 'growth'),
    'growth_limit', (select monthly_records from plan_limits where plan = 'growth'),
    'steps', coalesce((select jsonb_agg(x order by x.workflow) from (
      select workflow, count(*)::int as calls, round(avg(input_tokens)) as avg_input,
        round(avg(output_tokens)) as avg_output, avg(cost_usd) as avg_cost_usd,
        avg(input_tokens * rin / 1e6 + output_tokens * rout / 1e6) as avg_reference_usd,
        count(*) filter (where status = 'error')::int as errors
      from ai_runs group by workflow) x), '[]'),
    'per_run', (select jsonb_build_object(
        'runs', count(*), 'input', avg(i), 'output', avg(o), 'records', avg(n),
        'cost_usd', avg(c), 'reference_usd', avg(i * rin / 1e6 + o * rout / 1e6))
      from (select upload_id, sum(input_tokens) i, sum(output_tokens) o, sum(cost_usd) c,
              coalesce(sum(records) filter (where workflow = 'classify'), 0) n
            from ai_runs where upload_id is not null and status = 'ok'
            group by upload_id having count(*) filter (where workflow = 'classify') > 0) t),
    'month', (select jsonb_build_object(
        'active_customers', count(distinct user_id),
        'cost_usd', coalesce(sum(cost_usd), 0),
        'reference_usd', coalesce(sum(input_tokens * rin / 1e6 + output_tokens * rout / 1e6), 0),
        'classified_records', coalesce(sum(records) filter (where workflow = 'classify'), 0))
      from ai_runs where created_at >= date_trunc('month', now()) and user_id is not null)
  );
end $$;

do $$
declare f text;
begin
  foreach f in array array['records_used(uuid)','usage_summary()','change_plan(text)',
    'log_failure(text,text,uuid)','decide_draft(uuid,text,text,text)','dashboard_data()',
    'set_setting(text,jsonb)','admin_overview()','economics()']
  loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
  revoke all on function public.records_used(uuid) from authenticated;
end $$;

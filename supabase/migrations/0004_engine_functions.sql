-- Functions called only by n8n through its Postgres credential. Not exposed to the website.
create schema if not exists engine;
revoke all on schema engine from public, anon, authenticated;

create or replace function engine.try_jsonb(t text) returns jsonb language plpgsql immutable as $$
declare s int; e int; body text;
begin
  if t is null then return null; end if;
  s := position('{' in t);
  e := length(t) - position('}' in reverse(t)) + 1;
  if s = 0 or e <= s then return null; end if;
  body := substring(t from s for e - s + 1);
  return body::jsonb;
exception when others then return null;
end $$;

create or replace function engine.try_numeric(t text) returns numeric language plpgsql immutable as $$
begin
  return nullif(regexp_replace(coalesce(t, ''), '[^0-9.\-]', '', 'g'), '')::numeric(14,2);
exception when others then return null;
end $$;

create or replace function engine.try_date(t text) returns date language plpgsql immutable as $$
declare m text[];
begin
  if t is null or btrim(t) = '' then return null; end if;
  -- Excel date cells arrive as a day number counted from 1899-12-30 (here: years 1954 to 2119).
  if btrim(t) ~ '^[2-7]\d{4}(\.\d+)?$' then return date '1899-12-30' + floor(btrim(t)::numeric)::int; end if;
  m := regexp_match(t, '^\s*(\d{4})-(\d{1,2})-(\d{1,2})');
  if m is not null then return make_date(m[1]::int, m[2]::int, m[3]::int); end if;
  m := regexp_match(t, '^\s*(\d{1,2})[/.\-](\d{1,2})[/.\-](\d{4})');
  if m is not null then
    if m[2]::int > 12 then return make_date(m[3]::int, m[1]::int, m[2]::int); end if;
    return make_date(m[3]::int, m[2]::int, m[1]::int);
  end if;
  return null;
exception when others then return null;
end $$;

create or replace function engine.assert_no_drill() returns void language plpgsql as $$
begin
  if (select value from public.app_settings where key = 'failure_drill') = 'true'::jsonb then
    raise exception 'Failure drill: the analysis service is switched off on purpose. Please try again shortly.';
  end if;
end $$;

create or replace function engine.context(p_prompt text, p_version text default null) returns jsonb
language sql stable as $$
  select jsonb_build_object(
    'prompt', pr.body, 'version', pr.version,
    'model', (select value #>> '{}' from public.app_settings where key = 'model'))
  from public.prompts pr
  where pr.name = p_prompt
    and case when nullif(p_version, '') is null then pr.active else pr.version = p_version end
  limit 1
$$;

create or replace function engine.log_ai(p_user uuid, p_workflow text, p_upload uuid, p_finding uuid,
  p_response jsonb, p_version text, p_records int default null) returns void language sql as $$
  insert into public.ai_runs (user_id, workflow, upload_id, finding_id, model, prompt_version, records,
    input_tokens, output_tokens, cost_usd, status, error)
  values (p_user, p_workflow, p_upload, p_finding, p_response->>'model', p_version, p_records,
    coalesce((p_response->'usage'->>'prompt_tokens')::int, 0),
    coalesce((p_response->'usage'->>'completion_tokens')::int, 0),
    -- OpenRouter reports a cost. DeepSeek reports tokens only, so its Flash list price is applied:
    -- off-peak per million 0.003 cached input, 0.15 input, 0.60 output; double on weekdays 01-04 and 06-10 UTC.
    coalesce((p_response->'usage'->>'cost')::numeric,
      case when p_response->>'model' like 'deepseek-%flash%' then
        (coalesce((p_response->'usage'->>'prompt_cache_hit_tokens')::numeric, 0) * 0.003
          + coalesce((p_response->'usage'->>'prompt_cache_miss_tokens')::numeric, (p_response->'usage'->>'prompt_tokens')::numeric, 0) * 0.15
          + coalesce((p_response->'usage'->>'completion_tokens')::numeric, 0) * 0.60) / 1000000
        * case when extract(isodow from now() at time zone 'utc') <= 5
            and extract(hour from now() at time zone 'utc')::int in (1, 2, 3, 6, 7, 8, 9) then 2 else 1 end
      end, 0),
    case when p_response->'choices' is null then 'error' else 'ok' end,
    case when p_response->'choices' is null then left(coalesce(p_response->>'error', 'No answer from model'), 500) end)
$$;

create or replace function engine.content(p_response jsonb) returns jsonb language sql immutable as $$
  select engine.try_jsonb(p_response->'choices'->0->'message'->>'content')
$$;

-- Column mapping ------------------------------------------------------------

create or replace function engine.rule_mapping(p_headers jsonb) returns jsonb language plpgsql immutable as $$
declare
  f record; h text; used text[] := '{}'; result jsonb := '{}';
begin
  for f in select * from (values
    (1, 'order_id', '^(order(id|no|num|number|ref|reference)?)$|orderid|orderno|ordernum'),
    (2, 'sku', 'sku|itemcode|productcode|articleno'),
    (3, 'customer_ref', 'customer|buyer|client|shopper'),
    (4, 'vendor_ref', 'vendor|supplier|seller|brand'),
    (5, 'rider_ref', 'rider|courier|driver|carrier|deliverypartner|shippedby'),
    (6, 'reason', 'reason|complaint|issue|why'),
    (7, 'notes', 'note|comment|message|remark|feedback'),
    (8, 'refund_amount', 'refund|amount|value|total'),
    (9, 'date', 'date|createdat|returnedon|time'),
    (10, 'product', 'product|itemname|title|item')
  ) v(ord, field, pattern) order by ord
  loop
    for h in select jsonb_array_elements_text(p_headers) loop
      if not h = any(used) and lower(regexp_replace(h, '[^a-zA-Z0-9]', '', 'g')) ~ f.pattern then
        used := used || h;
        result := result || jsonb_build_object(f.field, h);
        exit;
      end if;
    end loop;
  end loop;
  return result;
end $$;

-- Turns raw rows into typed records using a field -> column mapping.
create or replace function engine.mapped_rows(p_upload uuid, m jsonb)
returns table (row_no int, order_id text, sku text, product text, customer_ref text, vendor_ref text,
  rider_ref text, reason_raw text, notes_raw text, refund_raw text, refund_amount numeric,
  date_raw text, incident_date date, dedupe_key text)
language sql stable as $$
  with r as (
    select u.row_no,
      nullif(btrim(u.data->>(m->>'order_id')), '') order_id,
      nullif(btrim(u.data->>(m->>'sku')), '') sku,
      nullif(btrim(u.data->>(m->>'product')), '') product,
      nullif(btrim(u.data->>(m->>'customer_ref')), '') customer_ref,
      nullif(btrim(u.data->>(m->>'vendor_ref')), '') vendor_ref,
      nullif(btrim(u.data->>(m->>'rider_ref')), '') rider_ref,
      nullif(left(btrim(u.data->>(m->>'reason')), 600), '') reason_raw,
      nullif(left(btrim(u.data->>(m->>'notes')), 1200), '') notes_raw,
      nullif(btrim(u.data->>(m->>'refund_amount')), '') refund_raw,
      nullif(btrim(u.data->>(m->>'date')), '') date_raw
    from public.upload_rows u where u.upload_id = p_upload
  )
  select row_no, order_id, sku, product, customer_ref, vendor_ref, rider_ref, reason_raw, notes_raw,
    refund_raw, engine.try_numeric(refund_raw), date_raw, engine.try_date(date_raw),
    md5(lower(concat_ws('|', order_id, sku, reason_raw, notes_raw, refund_raw, date_raw,
      case when order_id is null then row_no::text end)))
  from r
$$;

create or replace function engine.validate(p_upload uuid, m jsonb, p_kind text) returns jsonb
language plpgsql stable as $$
declare s record; issues jsonb := '[]';
begin
  select count(*) total,
    count(*) filter (where order_id is null) no_order,
    count(*) filter (where reason_raw is null and notes_raw is null) no_text,
    count(*) - count(distinct dedupe_key) dupes,
    count(*) filter (where refund_raw is not null and refund_amount is null) bad_amount,
    count(*) filter (where date_raw is not null and incident_date is null) bad_date
  into s from engine.mapped_rows(p_upload, m);

  if p_kind = 'returns' then
    if m->>'reason' is null and m->>'notes' is null then
      issues := issues || jsonb_build_object('level','error','message','No return reason or notes column is mapped. One of them is required.');
    end if;
    if m->>'order_id' is null and m->>'sku' is null then
      issues := issues || jsonb_build_object('level','error','message','Map an order ID or SKU column so returns can be traced.');
    end if;
    if (m->>'reason' is not null or m->>'notes' is not null) and s.no_text > 0 then
      issues := issues || jsonb_build_object('level','warning','message', s.no_text || ' rows have no reason or notes and will be skipped.');
    end if;
    if m->>'vendor_ref' is null then issues := issues || jsonb_build_object('level','warning','message','No vendor column: vendor scorecards will not be produced.'); end if;
    if m->>'rider_ref' is null then issues := issues || jsonb_build_object('level','warning','message','No rider or courier column: delivery scorecards will not be produced.'); end if;
    if m->>'customer_ref' is null then issues := issues || jsonb_build_object('level','warning','message','No customer column: repeat-claim patterns cannot be checked.'); end if;
    if m->>'refund_amount' is null then issues := issues || jsonb_build_object('level','warning','message','No refund amount column: financial impact will be blank.'); end if;
  else
    if m->>'order_id' is null then
      issues := issues || jsonb_build_object('level','error','message','An orders file needs an order ID column.');
    end if;
  end if;
  if m->>'order_id' is not null and s.no_order > 0 then
    issues := issues || jsonb_build_object('level','warning','message', s.no_order || ' rows have an empty order ID.');
  end if;
  if s.dupes > 0 then issues := issues || jsonb_build_object('level','warning','message', s.dupes || ' duplicate rows will be imported once.'); end if;
  if s.bad_amount > 0 then issues := issues || jsonb_build_object('level','warning','message', s.bad_amount || ' refund amounts could not be read as numbers.'); end if;
  if s.bad_date > 0 then issues := issues || jsonb_build_object('level','warning','message', s.bad_date || ' dates could not be read. Use YYYY-MM-DD or DD/MM/YYYY.'); end if;
  return issues;
end $$;

-- Intake --------------------------------------------------------------------

create or replace function engine.intake_start(p jsonb) returns setof jsonb language plpgsql as $$
declare u public.uploads;
begin
  update public.uploads set status = 'mapping', error = null, updated_at = now()
  where id = (p->>'upload_id')::uuid and user_id = (p->>'user_id')::uuid
    and status in ('uploaded','failed','needs_confirmation')
  returning * into u;
  if u.id is null then return; end if;
  insert into public.jobs (execution_id, user_id, upload_id, workflow)
  values (p->>'execution_id', u.user_id, u.id, 'intake');
  return next jsonb_build_object('upload_id', u.id, 'kind', u.kind, 'filename', u.filename);
end $$;

create or replace function engine.intake_save_rows(p jsonb) returns jsonb language plpgsql as $$
declare j public.jobs; k text; n int;
begin
  perform engine.assert_no_drill();
  select * into j from public.jobs where execution_id = p->>'execution_id';
  select kind into k from public.uploads where id = j.upload_id;
  n := coalesce(jsonb_array_length(p->'rows'), 0);
  if n = 0 then raise exception 'The file has no data rows. Check that the first row holds column names.'; end if;
  if n > 3000 then raise exception 'The file has % rows. The limit is 3000 rows per file.', n; end if;
  delete from public.upload_rows where upload_id = j.upload_id;
  insert into public.upload_rows (upload_id, user_id, row_no, data)
  select j.upload_id, j.user_id, t.i, t.v from jsonb_array_elements(p->'rows') with ordinality t(v, i);
  update public.uploads set row_count = n, headers = p->'headers',
    sample_rows = (select jsonb_agg(data order by row_no) from public.upload_rows where upload_id = j.upload_id and row_no <= 5),
    updated_at = now()
  where id = j.upload_id;
  return engine.context('mapping') || jsonb_build_object('input', jsonb_build_object(
    'file_kind', k, 'columns', p->'headers',
    'sample_rows', (select jsonb_agg(data order by row_no) from public.upload_rows where upload_id = j.upload_id and row_no <= 5)));
end $$;

create or replace function engine.intake_save_mapping(p jsonb) returns jsonb language plpgsql as $$
declare j public.jobs; u public.uploads; ai jsonb; rules jsonb; merged jsonb := '{}'; detail jsonb := '{}';
  f text; col text; conf numeric;
begin
  select * into j from public.jobs where execution_id = p->>'execution_id';
  select * into u from public.uploads where id = j.upload_id;
  perform engine.log_ai(j.user_id, 'mapping', j.upload_id, null, p->'response', p->>'version', u.row_count);
  ai := engine.content(p->'response')->'mapping';
  rules := engine.rule_mapping(u.headers);
  foreach f in array array['order_id','sku','product','customer_ref','vendor_ref','rider_ref','reason','notes','refund_amount','date'] loop
    col := ai->f->>'column';
    if col is not null and u.headers ? col then
      conf := coalesce(engine.try_numeric(ai->f->>'confidence'), 0.5);
      merged := merged || jsonb_build_object(f, col);
      detail := detail || jsonb_build_object(f, jsonb_build_object('column', col, 'confidence', least(conf, 1), 'source', 'ai'));
    elsif ai is null and rules ? f then
      merged := merged || jsonb_build_object(f, rules->>f);
      detail := detail || jsonb_build_object(f, jsonb_build_object('column', rules->>f, 'confidence', 0.5, 'source', 'name match'));
    end if;
  end loop;
  update public.uploads set status = 'needs_confirmation', ai_mapping = detail, column_mapping = merged,
    validation = engine.validate(u.id, merged, u.kind), updated_at = now()
  where id = u.id;
  update public.jobs set status = 'done', finished_at = now() where execution_id = j.execution_id;
  return jsonb_build_object('upload_id', u.id, 'used_ai', ai is not null);
end $$;

-- Analysis ------------------------------------------------------------------

create or replace function engine.analyze_start(p jsonb) returns setof jsonb language plpgsql as $$
declare u public.uploads; a uuid;
begin
  update public.uploads set status = 'analyzing', error = null, column_mapping = p->'mapping', updated_at = now()
  where id = (p->>'upload_id')::uuid and user_id = (p->>'user_id')::uuid
    and status in ('needs_confirmation','failed') and headers is not null
  returning * into u;
  if u.id is null then return; end if;
  insert into public.analyses (user_id, upload_id) values (u.user_id, u.id) returning id into a;
  insert into public.jobs (execution_id, user_id, upload_id, analysis_id, workflow)
  values (p->>'execution_id', u.user_id, u.id, a, 'analyze');
  return next jsonb_build_object('upload_id', u.id, 'analysis_id', a);
end $$;

create or replace function engine.analyze_import(p_exec text) returns jsonb language plpgsql as $$
declare j public.jobs; u public.uploads; l public.plan_limits; used int; incoming int; added int := 0; errs text;
begin
  perform engine.assert_no_drill();
  select * into j from public.jobs where execution_id = p_exec;
  select * into u from public.uploads where id = j.upload_id;
  perform pg_advisory_xact_lock(hashtext(j.user_id::text));
  select string_agg(i->>'message', ' ') into errs
  from jsonb_array_elements(engine.validate(u.id, u.column_mapping, u.kind)) i where i->>'level' = 'error';
  if errs is not null then raise exception '%', errs; end if;

  if u.kind = 'orders' then
    insert into public.orders (user_id, upload_id, order_id, sku, vendor_ref, rider_ref, customer_ref, order_date)
    select distinct on (order_id, coalesce(sku, '')) j.user_id, u.id, order_id, coalesce(sku, ''), vendor_ref, rider_ref, customer_ref, incident_date
    from engine.mapped_rows(u.id, u.column_mapping) where order_id is not null
    on conflict (user_id, order_id, sku) do nothing;
    get diagnostics added = row_count;
  else
    select count(distinct r.dedupe_key) into incoming
    from engine.mapped_rows(u.id, u.column_mapping) r
    where (r.reason_raw is not null or r.notes_raw is not null)
      and not exists (select 1 from public.incidents i where i.user_id = j.user_id and i.dedupe_key = r.dedupe_key);
    select pl.* into l from public.plan_limits pl join public.profiles pr on pr.plan = pl.plan where pr.id = j.user_id;
    used := public.records_used(j.user_id);
    if used + incoming > l.monthly_records then
      raise exception 'Plan limit reached: this file adds % records but you have % of % left this month on the % plan. Upgrade your plan or upload a smaller file.',
        incoming, greatest(l.monthly_records - used, 0), l.monthly_records, l.label;
    end if;
    insert into public.incidents (user_id, upload_id, row_no, dedupe_key, order_id, sku, product, customer_ref,
      vendor_ref, rider_ref, reason_raw, notes_raw, refund_amount, incident_date)
    select distinct on (r.dedupe_key) j.user_id, u.id, r.row_no, r.dedupe_key, r.order_id, r.sku, r.product, r.customer_ref,
      r.vendor_ref, r.rider_ref, r.reason_raw, r.notes_raw, r.refund_amount, r.incident_date
    from engine.mapped_rows(u.id, u.column_mapping) r
    where r.reason_raw is not null or r.notes_raw is not null
    order by r.dedupe_key, r.row_no
    on conflict (user_id, dedupe_key) do nothing;
    get diagnostics added = row_count;
  end if;
  update public.uploads set imported_count = coalesce(imported_count, 0) + added,
    skipped_count = row_count - (coalesce(imported_count, 0) + added), updated_at = now() where id = u.id;
  return jsonb_build_object('imported', added);
end $$;

-- One output item per batch of 25 unclassified records; a single empty item when there are none.
create or replace function engine.classify_batches(p_exec text) returns setof jsonb language plpgsql as $$
declare j public.jobs; found_any boolean := false; b record;
begin
  select * into j from public.jobs where execution_id = p_exec;
  for b in
    select jsonb_agg(item order by rn) items from (
      select row_number() over (order by row_no) rn,
        jsonb_build_object('id', id, 'reason', reason_raw, 'notes', notes_raw, 'product', product) item
      from public.incidents where upload_id = j.upload_id and category is null) t
    group by (rn - 1) / 25 order by (rn - 1) / 25
  loop
    found_any := true;
    return next jsonb_build_object('has_batch', true, 'user_id', j.user_id, 'upload_id', j.upload_id, 'items', b.items);
  end loop;
  if not found_any then return next jsonb_build_object('has_batch', false); end if;
end $$;

create or replace function engine.parse_classification(p_items jsonb, p_response jsonb)
returns table (id text, category text, confidence numeric, needs_review boolean, suspicious boolean, rationale text)
language sql immutable as $$
  with answers as (
    select a from jsonb_array_elements(
      case when jsonb_typeof(engine.content(p_response)->'results') = 'array'
        then engine.content(p_response)->'results' else '[]'::jsonb end) a
  ),
  joined as (
    select i->>'id' id, (select a from answers where a->>'id' = i->>'id' limit 1) a
    from jsonb_array_elements(p_items) i
  ),
  clean as (
    select id,
      case when a->>'category' in ('size_fit','not_as_described','defect_quality','damaged_delivery',
        'wrong_missing','delivery_delay','change_of_mind','unusual_activity','unknown')
        then a->>'category' else 'unknown' end category,
      least(greatest(coalesce(engine.try_numeric(a->>'confidence'), 0), 0), 1) confidence,
      coalesce(lower(a->>'needs_review') = 'true', false) flagged,
      coalesce(lower(a->>'suspicious_input') = 'true', false) suspicious,
      coalesce(left(a->>'rationale', 300), 'The model returned no usable answer for this record.') rationale
    from joined
  )
  select id, category, confidence,
    flagged or suspicious or confidence < 0.6 or category in ('unknown','unusual_activity'),
    suspicious, rationale
  from clean
$$;

create or replace function engine.classify_apply(p jsonb) returns jsonb language plpgsql as $$
declare n int; r int;
begin
  perform engine.log_ai((p->>'user_id')::uuid, 'classify', (p->>'upload_id')::uuid, null,
    p->'response', p->>'version', jsonb_array_length(p->'items'));
  update public.incidents i set category = c.category, confidence = c.confidence, needs_review = c.needs_review,
    review_status = case when c.needs_review then 'pending' else 'auto' end,
    ai_rationale = c.rationale, suspicious_input = c.suspicious
  from engine.parse_classification(p->'items', p->'response') c
  where i.id = c.id::uuid and i.user_id = (p->>'user_id')::uuid and i.category is null;
  get diagnostics n = row_count;
  select count(*) into r from engine.parse_classification(p->'items', p->'response') where needs_review;
  return jsonb_build_object('classified', n, 'review', r);
end $$;

create or replace function engine.eval_result(p jsonb) returns jsonb language sql as $$
  select jsonb_build_object(
    'version', p->>'version', 'model', p->'response'->>'model', 'usage', p->'response'->'usage',
    'results', (select jsonb_agg(to_jsonb(c)) from engine.parse_classification(p->'items', p->'response') c))
$$;

-- Scorecards and findings use explicit rules only; no model is involved here.
create or replace function engine.compute(p_user uuid) returns void language plpgsql as $$
begin
  delete from public.scorecards where user_id = p_user;
  insert into public.scorecards (user_id, party_type, ref, incidents, orders, refund_total, category_mix,
    score, factors, period_start, period_end)
  with long as (
    select 'vendor' party_type, vendor_ref ref, i.* from public.incidents i where user_id = p_user and vendor_ref is not null
    union all select 'rider', rider_ref, i.* from public.incidents i where user_id = p_user and rider_ref is not null
    union all select 'sku', sku, i.* from public.incidents i where user_id = p_user and sku is not null
    union all select 'customer', customer_ref, i.* from public.incidents i where user_id = p_user and customer_ref is not null
  ),
  counted as (
    select party_type, ref, category, count(*) n from long where category is not null group by 1, 2, 3
  ),
  agg as (
    select party_type, ref, count(*)::int n, coalesce(sum(refund_amount), 0) refunds,
      count(*) filter (where review_status = 'pending')::int unverified,
      count(*) filter (where review_status <> 'pending' and category = any(
        case party_type
          when 'vendor' then array['defect_quality','wrong_missing','not_as_described']
          when 'rider' then array['damaged_delivery','delivery_delay']
          when 'sku' then array['defect_quality','not_as_described','size_fit','damaged_delivery']
          else array['change_of_mind','unusual_activity'] end))::int attributable,
      min(incident_date) d1, max(incident_date) d2
    from long group by 1, 2
  ),
  withorders as (
    select a.*, case a.party_type
      when 'vendor' then (select count(distinct order_id) from public.orders where user_id = p_user and vendor_ref = a.ref)
      when 'rider' then (select count(distinct order_id) from public.orders where user_id = p_user and rider_ref = a.ref)
      when 'sku' then (select count(distinct order_id) from public.orders where user_id = p_user and sku = a.ref)
      else (select count(distinct order_id) from public.orders where user_id = p_user and customer_ref = a.ref)
      end::int orders
    from agg a
  )
  select p_user, party_type, ref, n, nullif(orders, 0), refunds,
    coalesce((select jsonb_object_agg(c.category, c.n) from counted c where c.party_type = w.party_type and c.ref = w.ref), '{}'),
    case
      when n - unverified < 5 then null
      when orders >= 10 then round(100 * (1 - least(attributable::numeric / orders * 4, 1)))::int
      else round(100 * (1 - attributable::numeric / n))::int
    end,
    jsonb_build_array(
      attributable || ' of ' || n || ' records fall in categories linked to this ' || party_type,
      unverified || ' records are awaiting review and do not lower the score',
      case when orders >= 10 then 'Rate measured against ' || orders || ' orders; a 25% linked rate scores 0'
        else 'No order volume for this party, so the score is the share of its returns not linked to it' end,
      case when n - unverified < 5 then 'Fewer than 5 reviewed records: no score is given' else 'Sample size: ' || (n - unverified) || ' reviewed records' end),
    d1, d2
  from withorders w;

  insert into public.findings (user_id, rule, party_type, party_ref, category, title, severity, confidence, evidence_ids, metrics)
  with base as (select * from public.incidents where user_id = p_user and category is not null),
  sku as (
    select 'sku_cluster' rule, 'sku' party_type, b.sku party_ref, b.category,
      count(*)::int n, (select count(*) from base x where x.sku = b.sku)::int total,
      coalesce(sum(refund_amount), 0) refunds, array_agg(id) ids
    from base b where b.sku is not null and b.category not in ('unknown','unusual_activity')
    group by b.sku, b.category
    having count(*) >= 4 and count(*) >= 0.4 * (select count(*) from base x where x.sku = b.sku)
  ),
  rider as (
    select 'rider_delivery', 'rider', b.rider_ref, '', count(*) filter (where category in ('damaged_delivery','delivery_delay'))::int,
      count(*)::int, coalesce(sum(refund_amount) filter (where category in ('damaged_delivery','delivery_delay')), 0),
      array_agg(id) filter (where category in ('damaged_delivery','delivery_delay'))
    from base b where b.rider_ref is not null group by b.rider_ref
    having count(*) filter (where category in ('damaged_delivery','delivery_delay')) >= 4
      and count(*) filter (where category in ('damaged_delivery','delivery_delay')) >= 0.5 * count(*)
  ),
  vendor as (
    select 'vendor_fulfilment', 'vendor', b.vendor_ref, '', count(*) filter (where category in ('wrong_missing','defect_quality'))::int,
      count(*)::int, coalesce(sum(refund_amount) filter (where category in ('wrong_missing','defect_quality')), 0),
      array_agg(id) filter (where category in ('wrong_missing','defect_quality'))
    from base b where b.vendor_ref is not null group by b.vendor_ref
    having count(*) filter (where category in ('wrong_missing','defect_quality')) >= 4
      and count(*) filter (where category in ('wrong_missing','defect_quality')) >= 0.4 * count(*)
  ),
  customer as (
    select 'repeat_claims', 'customer', b.customer_ref, '', count(*)::int, count(*)::int,
      coalesce(sum(refund_amount), 0), array_agg(id)
    from base b where b.customer_ref is not null group by b.customer_ref having count(*) >= 4
  ),
  latest as (select max(incident_date) d from base),
  spike as (
    select 'sudden_change', 'category', b.category, b.category,
      count(*) filter (where b.incident_date > l.d - 30)::int,
      count(*) filter (where b.incident_date <= l.d - 30 and b.incident_date > l.d - 60)::int,
      coalesce(sum(refund_amount) filter (where b.incident_date > l.d - 30), 0),
      array_agg(b.id) filter (where b.incident_date > l.d - 30)
    from base b cross join latest l where b.incident_date is not null and b.category <> 'unknown'
    group by b.category
    having count(*) filter (where b.incident_date > l.d - 30) >= 5
      and count(*) filter (where b.incident_date <= l.d - 30 and b.incident_date > l.d - 60) >= 1
      and count(*) filter (where b.incident_date > l.d - 30)
        >= 2 * count(*) filter (where b.incident_date <= l.d - 30 and b.incident_date > l.d - 60)
  ),
  checked as (
    select b.id, b.refund_amount,
      not exists (select 1 from public.orders o where o.user_id = p_user and o.order_id = b.order_id
        and (o.sku = '' or b.sku is null or o.sku = b.sku)) as differs
    from base b where b.order_id is not null and exists (select 1 from public.orders where user_id = p_user)
  ),
  mismatch as (
    select 'data_mismatch', 'data', 'orders file', '',
      count(*) filter (where differs)::int, count(*)::int,
      coalesce(sum(refund_amount) filter (where differs), 0), array_agg(id) filter (where differs)
    from checked having count(*) filter (where differs) >= 4
  ),
  every as (select * from sku union all select * from rider union all select * from vendor union all select * from customer
    union all select * from spike union all select * from mismatch)
  select p_user, rule, party_type, party_ref, category,
    case rule
      when 'sku_cluster' then party_ref || ': ' || n || ' of ' || total || ' returns are ' || public.category_label(category)
      when 'rider_delivery' then party_ref || ': ' || n || ' of ' || total || ' linked returns report damage or delay'
      when 'vendor_fulfilment' then party_ref || ': ' || n || ' of ' || total || ' returns report a wrong, missing or defective item'
      when 'sudden_change' then 'Sudden rise: ' || public.category_label(category) || ' returns went from ' || total || ' to ' || n || ' in the latest 30 days of data'
      when 'data_mismatch' then n || ' of ' || total || ' returns do not match your orders file (unknown order ID or different SKU)'
      else party_ref || ': ' || n || ' return claims. Worth reviewing; this is not proof of misuse'
    end,
    case when rule = 'repeat_claims' then 'low' when rule = 'data_mismatch' then 'medium' when n >= 8 or refunds >= 500 then 'high' when n >= 5 then 'medium' else 'low' end,
    case when rule = 'repeat_claims' then 'low' when n >= 8 then 'high' when n >= 5 then 'medium' else 'low' end,
    ids, jsonb_build_object('matching', n, 'total', total, 'refunds', refunds)
  from every
  on conflict (user_id, rule, party_type, party_ref, category) do update set
    title = excluded.title, severity = excluded.severity, confidence = excluded.confidence,
    evidence_ids = excluded.evidence_ids, metrics = excluded.metrics, updated_at = now();
end $$;

create or replace function engine.analyze_compute(p_exec text) returns jsonb language plpgsql as $$
declare j public.jobs;
begin
  select * into j from public.jobs where execution_id = p_exec;
  perform engine.compute(j.user_id);
  update public.analyses set metrics = (
    select jsonb_build_object('records', count(*), 'refunds', coalesce(sum(refund_amount), 0),
      'needs_review', count(*) filter (where needs_review), 'suspicious', count(*) filter (where suspicious_input))
    from public.incidents where upload_id = j.upload_id)
  where id = j.analysis_id;
  return engine.context('explain') || jsonb_build_object('input', jsonb_build_object('findings', coalesce((
    select jsonb_agg(jsonb_build_object('id', f.id, 'title', f.title, 'metrics', f.metrics,
      'examples', (select jsonb_agg(coalesce(i.reason_raw, '') || ' ' || coalesce(i.notes_raw, '')) from (
        select * from public.incidents where id = any(f.evidence_ids) limit 4) i)))
    from (select * from public.findings where user_id = j.user_id and explanation is null
      order by case severity when 'high' then 1 when 'medium' then 2 else 3 end limit 8) f), '[]')));
end $$;

create or replace function engine.analyze_finish(p jsonb) returns jsonb language plpgsql as $$
declare j public.jobs; items jsonb;
begin
  select * into j from public.jobs where execution_id = p->>'execution_id';
  perform engine.log_ai(j.user_id, 'explain', j.upload_id, null, p->'response', p->>'version', null);
  items := engine.content(p->'response')->'explanations';
  if jsonb_typeof(items) = 'array' then
    update public.findings f set explanation = left(e->>'text', 900)
    from jsonb_array_elements(items) e where f.id::text = e->>'id' and f.user_id = j.user_id;
  end if;
  update public.analyses set status = 'done', completed_at = now() where id = j.analysis_id;
  update public.uploads set status = 'done', updated_at = now() where id = j.upload_id;
  update public.jobs set status = 'done', finished_at = now() where execution_id = j.execution_id;
  return jsonb_build_object('ok', true);
end $$;

-- Investigation ---------------------------------------------------------------

create or replace function engine.investigate_start(p jsonb) returns setof jsonb language plpgsql as $$
declare f public.findings;
begin
  update public.findings set status = 'investigating', updated_at = now()
  where id = (p->>'finding_id')::uuid and user_id = (p->>'user_id')::uuid
  returning * into f;
  if f.id is null then return; end if;
  insert into public.jobs (execution_id, user_id, finding_id, workflow)
  values (p->>'execution_id', f.user_id, f.id, 'investigate');
  return next jsonb_build_object('finding_id', f.id);
end $$;

create or replace function engine.investigate_context(p_exec text) returns jsonb language plpgsql as $$
declare j public.jobs; f public.findings;
begin
  perform engine.assert_no_drill();
  select * into j from public.jobs where execution_id = p_exec;
  select * into f from public.findings where id = j.finding_id;
  return engine.context('investigate') || jsonb_build_object('input', jsonb_build_object(
    'finding', f.title, 'party_type', f.party_type, 'party', f.party_ref, 'metrics', f.metrics,
    'records', (select jsonb_agg(jsonb_build_object('order', order_id, 'sku', sku, 'product', product,
      'vendor', vendor_ref, 'rider', rider_ref, 'date', incident_date, 'refund', refund_amount,
      'reason', reason_raw, 'notes', notes_raw, 'category', category, 'verified_by_person', review_status in ('confirmed','corrected')))
      from (select * from public.incidents where id = any(f.evidence_ids) order by incident_date desc nulls last limit 30) t)));
end $$;

create or replace function engine.investigate_save(p jsonb) returns jsonb language plpgsql as $$
declare j public.jobs; r jsonb;
begin
  select * into j from public.jobs where execution_id = p->>'execution_id';
  perform engine.log_ai(j.user_id, 'investigate', null, j.finding_id, p->'response', p->>'version', null);
  r := engine.content(p->'response');
  if r is null or coalesce(r->>'message', '') = '' then
    update public.findings set status = 'open' where id = j.finding_id;
    update public.jobs set status = 'failed', finished_at = now(),
      error = 'The model did not return a usable report. Please try again.' where execution_id = j.execution_id;
    insert into public.workflow_errors (user_id, source, node, message, execution_id)
    values (j.user_id, 'RS 4 Investigate', 'Save report', 'Unreadable model answer', j.execution_id);
    return jsonb_build_object('ok', false);
  end if;
  update public.drafts set status = 'rejected', decision_note = 'Replaced by a newer report', decided_at = now()
  where finding_id = j.finding_id and status = 'pending';
  insert into public.drafts (user_id, finding_id, report, recipient, message)
  values (j.user_id, j.finding_id, r - 'message' - 'recipient', left(r->>'recipient', 120), left(r->>'message', 4000));
  update public.jobs set status = 'done', finished_at = now() where execution_id = j.execution_id;
  return jsonb_build_object('ok', true);
end $$;

-- Scheduled work --------------------------------------------------------------

create or replace function engine.digest_candidates(p_user text default null) returns setof jsonb language sql as $$
  select engine.context('digest') || jsonb_build_object('user_id', p.id, 'input', jsonb_build_object(
    'company', p.company,
    'this_week', (select jsonb_build_object('records', count(*), 'refunds', coalesce(sum(refund_amount), 0))
      from public.incidents where user_id = p.id and created_at >= now() - interval '7 days'),
    'previous_week', (select jsonb_build_object('records', count(*), 'refunds', coalesce(sum(refund_amount), 0))
      from public.incidents where user_id = p.id and created_at >= now() - interval '14 days' and created_at < now() - interval '7 days'),
    'top_categories', (select jsonb_agg(x) from (select public.category_label(category) category, count(*) n
      from public.incidents where user_id = p.id and category is not null and created_at >= now() - interval '7 days'
      group by category order by count(*) desc limit 3) x),
    'open_findings', (select jsonb_agg(title) from (select title from public.findings where user_id = p.id and status in ('open','investigating')
      order by case severity when 'high' then 1 when 'medium' then 2 else 3 end limit 5) x),
    'waiting_for_review', (select count(*) from public.incidents where user_id = p.id and needs_review and review_status = 'pending'),
    'drafts_waiting', (select count(*) from public.drafts where user_id = p.id and status = 'pending')))
  from public.profiles p
  where case when nullif(p_user, '') is null then p.monitoring_enabled else p.id = p_user::uuid end
    and exists (select 1 from public.incidents i where i.user_id = p.id)
$$;

create or replace function engine.digest_save(p jsonb) returns jsonb language plpgsql as $$
declare txt text; m jsonb := p->'input';
begin
  perform engine.log_ai((p->>'user_id')::uuid, 'digest', null, null, p->'response', p->>'version', null);
  txt := engine.content(p->'response')->>'summary';
  if txt is null then
    txt := 'This week: ' || (m->'this_week'->>'records') || ' new return records. Previous week: '
      || (m->'previous_week'->>'records') || '. A written summary was not available, so only the figures are shown.';
    insert into public.workflow_errors (user_id, source, node, message)
    values ((p->>'user_id')::uuid, 'RS 5 Weekly digest', 'Summary', 'Model summary unavailable; saved figures only');
  end if;
  insert into public.digests (user_id, period_start, period_end, metrics, summary, trigger)
  values ((p->>'user_id')::uuid, current_date - 7, current_date, m, left(txt, 2000), coalesce(p->>'trigger', 'schedule'));
  return jsonb_build_object('ok', true);
end $$;

create or replace function engine.fail_job(p_exec text, p_message text) returns void language plpgsql as $$
declare j public.jobs;
begin
  update public.jobs set status = 'failed', error = p_message, finished_at = now()
  where execution_id = p_exec and status = 'running' returning * into j;
  if j.execution_id is null then return; end if;
  update public.uploads set status = 'failed', error = p_message, updated_at = now() where id = j.upload_id;
  update public.analyses set status = 'failed', error = p_message, completed_at = now() where id = j.analysis_id;
  update public.findings set status = 'open', updated_at = now() where id = j.finding_id;
end $$;

-- Called by the error workflow whenever another workflow fails.
create or replace function engine.record_error(p jsonb) returns jsonb language plpgsql as $$
declare exec text := p->'execution'->>'id'; raw text; shown text; j public.jobs;
begin
  raw := coalesce(p->'execution'->'error'->>'message', p->'trigger'->'error'->>'message', 'Unknown workflow error');
  shown := case
    when raw ~ '^(Failure drill|Plan limit|The file|No return|Map an|An orders)' then raw
    else 'The analysis service hit a problem and stopped. Nothing was lost. Please try again.' end;
  select * into j from public.jobs where execution_id = exec;
  insert into public.workflow_errors (user_id, upload_id, source, node, message, execution_id)
  values (j.user_id, j.upload_id, coalesce(p->'workflow'->>'name', 'unknown'),
    p->'execution'->>'lastNodeExecuted', left(raw, 800), exec);
  perform engine.fail_job(exec, left(shown, 500));
  return jsonb_build_object('ok', true);
end $$;

create or replace function engine.sweep_stuck() returns jsonb language plpgsql as $$
declare j record; n int := 0;
begin
  for j in select * from public.jobs where status = 'running' and started_at < now() - interval '30 minutes' loop
    perform engine.fail_job(j.execution_id, 'This run took too long and was stopped. Please try again.');
    insert into public.workflow_errors (user_id, upload_id, source, message, execution_id)
    values (j.user_id, j.upload_id, 'RS 5 Sweep', 'Run stuck for more than 30 minutes', j.execution_id);
    n := n + 1;
  end loop;
  return jsonb_build_object('stopped', n);
end $$;

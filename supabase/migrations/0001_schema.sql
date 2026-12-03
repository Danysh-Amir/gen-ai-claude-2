-- ReturnSignal schema. Safe to run once; scripts/migrate.mjs records applied files.

create table public.plan_limits (
  plan text primary key,
  label text not null,
  monthly_records int not null,
  price_usd numeric(10,2) not null
);
insert into public.plan_limits values
  ('starter', 'Starter', 100, 0),
  ('growth', 'Growth', 2000, 29);

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  company text,
  plan text not null default 'starter' references public.plan_limits(plan),
  role text not null default 'customer' check (role in ('customer','owner')),
  monitoring_enabled boolean not null default false,
  onboarded_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.uploads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  kind text not null default 'returns' check (kind in ('returns','orders')),
  filename text not null,
  file_path text not null,
  is_sample boolean not null default false,
  status text not null default 'uploaded'
    check (status in ('uploaded','mapping','needs_confirmation','analyzing','done','failed')),
  headers jsonb,
  sample_rows jsonb,
  ai_mapping jsonb,
  column_mapping jsonb,
  validation jsonb,
  row_count int,
  imported_count int,
  skipped_count int,
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index on public.uploads (user_id, created_at desc);

create table public.upload_rows (
  upload_id uuid not null references public.uploads(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  row_no int not null,
  data jsonb not null,
  primary key (upload_id, row_no)
);

create table public.incidents (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  upload_id uuid not null references public.uploads(id) on delete cascade,
  row_no int not null,
  dedupe_key text not null,
  order_id text,
  sku text,
  product text,
  customer_ref text,
  vendor_ref text,
  rider_ref text,
  reason_raw text,
  notes_raw text,
  refund_amount numeric(14,2),
  incident_date date,
  category text,
  confidence numeric(4,3),
  needs_review boolean not null default false,
  review_status text not null default 'pending'
    check (review_status in ('pending','auto','confirmed','corrected')),
  ai_rationale text,
  suspicious_input boolean not null default false,
  created_at timestamptz not null default now(),
  unique (user_id, dedupe_key)
);
create index on public.incidents (user_id, created_at);
create index on public.incidents (upload_id);

create table public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  upload_id uuid not null references public.uploads(id) on delete cascade,
  order_id text not null,
  sku text not null default '',
  vendor_ref text,
  rider_ref text,
  customer_ref text,
  order_date date,
  unique (user_id, order_id, sku)
);

create table public.analyses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  upload_id uuid not null references public.uploads(id) on delete cascade,
  status text not null default 'running' check (status in ('running','done','failed')),
  metrics jsonb,
  error text,
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

create table public.scorecards (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  party_type text not null check (party_type in ('vendor','rider','sku','customer')),
  ref text not null,
  incidents int not null,
  orders int,
  refund_total numeric(14,2) not null default 0,
  category_mix jsonb not null default '{}',
  score int,
  factors jsonb not null default '[]',
  period_start date,
  period_end date,
  computed_at timestamptz not null default now(),
  unique (user_id, party_type, ref)
);

create table public.findings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  rule text not null,
  party_type text not null,
  party_ref text not null,
  category text not null default '',
  title text not null,
  severity text not null check (severity in ('high','medium','low')),
  confidence text not null check (confidence in ('high','medium','low')),
  evidence_ids uuid[] not null default '{}',
  metrics jsonb not null default '{}',
  explanation text,
  status text not null default 'open' check (status in ('open','investigating','resolved','dismissed')),
  action_note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (user_id, rule, party_type, party_ref, category)
);

create table public.drafts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  finding_id uuid not null references public.findings(id) on delete cascade,
  report jsonb not null,
  recipient text,
  message text not null,
  edited_message text,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  decision_note text,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.digests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  period_start date not null,
  period_end date not null,
  metrics jsonb not null,
  summary text not null,
  trigger text not null default 'schedule',
  created_at timestamptz not null default now()
);

create table public.jobs (
  execution_id text primary key,
  user_id uuid references public.profiles(id) on delete cascade,
  upload_id uuid references public.uploads(id) on delete cascade,
  finding_id uuid references public.findings(id) on delete cascade,
  analysis_id uuid references public.analyses(id) on delete cascade,
  workflow text not null,
  status text not null default 'running' check (status in ('running','done','failed')),
  error text,
  started_at timestamptz not null default now(),
  finished_at timestamptz
);

create table public.ai_runs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  workflow text not null,
  upload_id uuid,
  finding_id uuid,
  model text,
  prompt_version text,
  records int,
  input_tokens int not null default 0,
  output_tokens int not null default 0,
  cost_usd numeric(14,8) not null default 0,
  status text not null default 'ok' check (status in ('ok','error')),
  error text,
  created_at timestamptz not null default now()
);

create table public.workflow_errors (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles(id) on delete set null,
  upload_id uuid,
  source text not null,
  node text,
  message text not null,
  execution_id text,
  created_at timestamptz not null default now()
);

create table public.prompts (
  name text not null,
  version text not null,
  body text not null,
  active boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (name, version)
);

create table public.app_settings (
  key text primary key,
  value jsonb not null
);
insert into public.app_settings values
  ('model', '"openrouter/free"'),
  ('usd_pkr', '280'),
  ('fixed_costs_usd', '0'),
  ('reference_price', '{"input_per_m": 0.15, "output_per_m": 0.60}'),
  ('failure_drill', 'false');

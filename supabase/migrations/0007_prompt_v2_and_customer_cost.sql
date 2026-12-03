-- Prompt v2 replaced v1 after the 30-case evaluation (eval/results.xlsx).
update public.prompts set active = (version = 'v2') where name = 'classify';

-- The customer's side of A11. Zero means "not measured yet".
insert into public.app_settings values ('manual_minutes_per_record', '0'), ('hourly_cost_usd', '0')
on conflict (key) do nothing;

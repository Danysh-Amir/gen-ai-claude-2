# ReturnSignal

Returns intelligence for small online shops. A customer uploads a returns export (CSV or Excel). The columns are matched, every
record is sorted by cause, unsure ones wait for a person, fixed rules find repeating patterns, and AI drafts follow-ups that a
person approves. Nothing is ever sent automatically.

Live site: https://gen-ai-ruby-six.vercel.app

## How it is built

```
Browser ──► Next.js on Vercel ──(webhook + secret)──► n8n ──► OpenRouter model
                │                                      │
                └──── signed-in queries (RLS) ──► Supabase ◄── Postgres node
                                        (Postgres, Auth, private file storage)
```

- The browser only talks to the website. The webhook secret stays on the server.
- Customers read their own rows through row level security.
- n8n uses its own nodes for all AI and data work. Calculations and rules are SQL functions in the `engine` schema, which the website cannot call.

## n8n workflows

| Workflow | Trigger | What it does |
|---|---|---|
| RS 1 Intake | Website webhook | Downloads the file, reads CSV/XLSX, asks the model to match columns, checks data quality |
| RS 2 Analyze | Website webhook | Imports rows, enforces the plan limit, classifies in batches, computes scorecards and findings, explains them |
| RS 3 Classify | Called by RS 2; test webhook | Sorts records into causes; unsure or suspicious ones go to review |
| RS 4 Investigate | Website webhook | Writes an evidence report and a draft message into the approval queue |
| RS 5 Weekly digest | Schedule (Mon 09:00 PKT, hourly sweep); website webhook | Weekly summary; fails runs stuck over 30 minutes |
| RS 6 Error logger | n8n Error Trigger | Records any failure and shows the customer a message with retry |

Exports are in [`n8n/workflows`](n8n/workflows). Every webhook requires the `x-webhook-secret` header.

## Set up

Needs Node 20+, a Supabase project and an n8n instance.

1. Create `.env` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `DIRECT_URL`, `N8N_API_KEY`, `WEBHOOK_SECRET`.
2. `npm install`
3. `node scripts/migrate.mjs` applies the database.
4. In n8n create three credentials (Postgres, Header Auth `x-webhook-secret`, OpenRouter) and put their IDs in `n8n/config.json`.
5. `node scripts/n8n-deploy.mjs` creates and activates the workflows.
6. `npm run dev`

On Vercel set only `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `WEBHOOK_SECRET`.
In Supabase turn off Authentication → Providers → Email → "Confirm email", and set the Site URL to the live address.

### Make an account the owner

Sign up on the site, then run this in the Supabase SQL editor:

```sql
update public.profiles set role = 'owner' where email = 'you@example.com';
```

## Tests

| Command | What it checks |
|---|---|
| `node scripts/db-test.mjs` | Whole database pipeline, plan limit, and two-account isolation, rolled back afterwards |
| `node scripts/e2e.mjs engine` | Live n8n run with a temporary user: intake, failure drill, retry, analysis, investigation, digest |
| `node scripts/eval.mjs v1 v2` | The 30-case test set through RS 3, written to `eval/results.xlsx` |
| `node scripts/n8n-runs.mjs` | Recent workflow runs with timings and errors |

Prompts are rows in `public.prompts` and the model name is in `public.app_settings`, so either can be changed and re-tested without editing a workflow.

## Honest limits

- `openrouter/free` routes to whichever free model is available. Speed and quality vary from run to run, and free accounts have a daily request cap.
- Scores reflect reports in the uploaded data, not proven fault.
- Checkout is a test-mode plan switch; no payment is taken.
- The sample files in `public/sample` are invented data.

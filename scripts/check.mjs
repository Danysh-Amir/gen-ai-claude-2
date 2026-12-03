// Read-only connectivity check: database, auth settings, n8n API.
import pg from "pg";
import { loadEnv, pgConfig } from "./env.mjs";

const env = loadEnv();

async function database() {
  const client = new pg.Client(pgConfig(env.DIRECT_URL));
  await client.connect();
  const { rows } = await client.query(
    "select current_user, (select count(*) from information_schema.tables where table_schema='public') as public_tables",
  );
  const tables = await client.query(
    "select table_name from information_schema.tables where table_schema='public' order by 1",
  );
  await client.end();
  return { ...rows[0], tables: tables.rows.map((r) => r.table_name) };
}

async function auth() {
  const res = await fetch(`${env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, {
    headers: { apikey: env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY },
  });
  const body = await res.json();
  return { status: res.status, email: body.external?.email, mailer_autoconfirm: body.mailer_autoconfirm };
}

async function n8n() {
  const headers = { "X-N8N-API-KEY": env.N8N_API_KEY };
  const base = "https://n8n.devplusops.com/api/v1";
  const list = await (await fetch(`${base}/workflows?limit=100`, { headers })).json();
  const versions = {};
  for (const wf of list.data ?? []) {
    for (const node of wf.nodes ?? []) {
      versions[node.type] = Math.max(versions[node.type] ?? 0, node.typeVersion);
    }
  }
  const creds = await fetch(`${base}/credentials`, { headers });
  const credBody = creds.ok ? await creds.json() : null;
  return {
    workflows: list.data?.length,
    versions,
    credentials: credBody
      ? credBody.data.map((c) => ({ id: c.id, name: c.name, type: c.type }))
      : `not listable (${creds.status})`,
  };
}

for (const [name, fn] of Object.entries({ database, auth, n8n })) {
  try {
    console.log(name, JSON.stringify(await fn(), null, 1));
  } catch (error) {
    console.log(name, "FAILED:", error.message);
  }
}

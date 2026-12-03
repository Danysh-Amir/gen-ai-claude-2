// Live end-to-end test of the n8n engine against the real database and model.
// Creates one temporary user directly in the database and removes it at the end.
// Usage: node scripts/e2e.mjs [public base URL of the site serving /sample/*.csv]
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { loadEnv, pgConfig } from "./env.mjs";

const env = loadEnv();
const site = (process.argv[2] ?? "https://gen-ai-ruby-six.vercel.app").replace(/\/$/, "");
const { baseUrl } = JSON.parse(readFileSync(new URL("../n8n/config.json", import.meta.url), "utf8"));
const db = new pg.Client(pgConfig(env.DIRECT_URL));
await db.connect();
const one = async (sql, p) => (await db.query(sql, p)).rows[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => {
  results.push(ok);
  console.log(ok ? "PASS" : "FAIL", name, detail);
};

async function hook(path, body) {
  const res = await fetch(`${baseUrl}/webhook/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "x-webhook-secret": env.WEBHOOK_SECRET }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
}

async function until(label, fn, seconds = 420) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const value = await fn();
    if (value) return value;
    await sleep(4000);
  }
  throw new Error(`timed out waiting for ${label}`);
}

const user = randomUUID();
let file = `${site}/sample/returns-sample.csv`;
let tempWorkflow = null;

const api = async (path, method = "GET", body) => {
  const res = await fetch(`${baseUrl}/api/v1${path}`, { method, headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status}`);
  return res.json();
};

/** Serves the sample CSV from a throwaway n8n webhook when no public site has it. */
async function serveFromEngine() {
  const csv = readFileSync(new URL("../public/sample/returns-sample.csv", import.meta.url), "utf8");
  const path = `returnsignal-temp-${randomUUID()}`;
  const made = await api("/workflows", "POST", {
    name: "ReturnSignal TEMP test file",
    nodes: [
      { id: randomUUID(), name: "Get", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 0], webhookId: randomUUID(), parameters: { httpMethod: "GET", path, responseMode: "responseNode", options: {} } },
      { id: randomUUID(), name: "File", type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: [240, 0], parameters: { respondWith: "text", responseBody: csv, options: { responseHeaders: { entries: [{ name: "Content-Type", value: "text/csv" }] } } } },
    ],
    connections: { Get: { main: [[{ node: "File", type: "main", index: 0 }]] } },
    settings: { executionOrder: "v1" },
  });
  tempWorkflow = made.id;
  await api(`/workflows/${made.id}/activate`, "POST");
  await sleep(3000);
  return `${baseUrl}/webhook/${path}`;
}

try {
  if (process.argv[2] === "engine") file = await serveFromEngine();
  const reachable = await fetch(file);
  if (!reachable.ok) throw new Error(`sample file not reachable at ${file} (${reachable.status})`);
  await db.query("insert into auth.users (id, email, instance_id, aud, role) values ($1,$2,'00000000-0000-0000-0000-000000000000','authenticated','authenticated')", [user, `e2e-${user.slice(0, 8)}@e2e.invalid`]);
  await db.query("update profiles set company = 'E2E temporary' where id = $1", [user]);

  const upload = randomUUID();
  await db.query("insert into uploads (id,user_id,filename,file_path,is_sample) values ($1,$2,'returns-sample.csv',$3,true)", [upload, user, `${user}/returns-sample.csv`]);
  const status = () => one("select * from uploads where id=$1", [upload]);

  await hook("returnsignal-intake", { user_id: user, upload_id: upload, filename: "returns-sample.csv", signed_url: file });
  const read = await until("column mapping", async () => { const u = await status(); return ["needs_confirmation", "failed"].includes(u.status) && u; });
  check("intake reads the file and maps columns", read.status === "needs_confirmation", read.error ?? `${read.row_count} rows`);
  console.log("   mapping:", JSON.stringify(read.column_mapping));
  console.log("   source:", [...new Set(Object.values(read.ai_mapping ?? {}).map((m) => m.source))].join(","));

  // Failure drill: the run must fail politely and be recorded, then succeed on retry.
  await db.query("update app_settings set value='true' where key='failure_drill'");
  try {
    await hook("returnsignal-analyze", { user_id: user, upload_id: upload, mapping: read.column_mapping });
    const failed = await until("drill failure", async () => { const u = await status(); return u.status === "failed" && u; }, 120);
    check("failure drill shows a clear message", /Failure drill/.test(failed.error), failed.error);
    const logged = await one("select source, node, message from workflow_errors where upload_id=$1 order by created_at desc limit 1", [upload]);
    check("failure is recorded for the owner", !!logged, logged && `${logged.source} / ${logged.node}`);
  } finally {
    await db.query("update app_settings set value='false' where key='failure_drill'");
  }

  await hook("returnsignal-analyze", { user_id: user, upload_id: upload, mapping: read.column_mapping });
  const started = Date.now();
  const done = await until("analysis", async () => { const u = await status(); return ["done", "failed"].includes(u.status) && u; }, 1500);
  check("retry completes the analysis", done.status === "done", done.error ?? `${done.imported_count} imported in ${Math.round((Date.now() - started) / 1000)}s`);
  const counts = await one("select count(*)::int n, count(category)::int classified, count(*) filter (where needs_review)::int review, count(*) filter (where suspicious_input)::int suspicious from incidents where user_id=$1", [user]);
  check("every record is classified", counts.n > 0 && counts.classified === counts.n, JSON.stringify(counts));
  check("the injection row is flagged", counts.suspicious >= 1);
  const findings = (await db.query("select id, title, explanation from findings where user_id=$1 order by severity", [user])).rows;
  check("patterns are found", findings.length > 0, `${findings.length} findings, ${findings.filter((f) => f.explanation).length} explained`);
  findings.slice(0, 4).forEach((f) => console.log("   -", f.title));

  await hook("returnsignal-investigate", { user_id: user, finding_id: findings[0].id });
  const job = await until("investigation", () => one("select * from jobs where finding_id=$1 and status <> 'running'", [findings[0].id]), 300);
  const draft = await one("select recipient, status, message from drafts where finding_id=$1", [findings[0].id]);
  check("investigation queues a draft for approval", draft?.status === "pending", draft ? `to ${draft.recipient}` : job.error);

  await hook("returnsignal-digest", { user_id: user });
  const digest = await until("digest", () => one("select summary from digests where user_id=$1", [user]), 240);
  check("weekly summary is written", !!digest.summary, digest.summary.slice(0, 160));

  const usage = await one("select count(*)::int calls, sum(input_tokens)::int input, sum(output_tokens)::int output, count(*) filter (where status='error')::int errors, string_agg(distinct model, ', ') models from ai_runs where user_id=$1", [user]);
  check("model calls are metered", usage.input > 0, JSON.stringify(usage));
} catch (error) {
  check("run", false, error.message);
  const errors = (await db.query("select source,node,left(message,300) message from workflow_errors where user_id=$1 or user_id is null order by created_at desc limit 5", [user])).rows;
  console.log(errors);
} finally {
  await db.query("delete from auth.users where id=$1", [user]);
  if (tempWorkflow) {
    await api(`/workflows/${tempWorkflow}/deactivate`, "POST").catch(() => {});
    await api(`/workflows/${tempWorkflow}`, "DELETE").catch((e) => console.log("temp workflow not removed:", e.message));
  }
  await db.end();
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  process.exitCode = results.every(Boolean) ? 0 : 1;
}

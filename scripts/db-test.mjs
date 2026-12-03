// Runs the whole database pipeline plus a two-account isolation check inside one
// transaction, then rolls it back. Nothing is left behind.
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import { loadEnv, pgConfig } from "./env.mjs";

const env = loadEnv();
const db = new pg.Client(pgConfig(env.DIRECT_URL));
await db.connect();
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const call = async (fn, arg) => (await one(`select engine.${fn}($1) as r`, [typeof arg === "string" ? arg : JSON.stringify(arg)])).r;
const reply = (obj) => ({ model: "test/model", usage: { prompt_tokens: 100, completion_tokens: 50 }, choices: [{ message: { content: "```json\n" + JSON.stringify(obj) + "\n```" } }] });

function parseCsv(text) {
  const [head, ...lines] = text.trim().split("\n").map((l) => [...l.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].slice(0, -1).map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"')));
  return { head, rows: lines.map((l) => Object.fromEntries(head.map((h, i) => [h, l[i] ?? ""]))) };
}

await db.query("begin");
try {
  const [a, b] = [randomUUID(), randomUUID()];
  for (const id of [a, b]) {
    await db.query("insert into auth.users (id, email, instance_id, aud, role) values ($1, $2, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated')", [id, `${id}@db-test.invalid`]);
  }
  const upload = randomUUID();
  await db.query("insert into uploads (id, user_id, filename, file_path) values ($1,$2,'t.csv',$3)", [upload, a, `${a}/t.csv`]);

  assert.equal((await db.query("select engine.intake_start($1)", [JSON.stringify({ execution_id: "x0", user_id: b, upload_id: upload })])).rowCount, 0, "another user cannot start intake");
  await call("intake_start", { execution_id: "x1", user_id: a, upload_id: upload });
  const { head, rows } = parseCsv(readFileSync(new URL("../public/sample/returns-sample.csv", import.meta.url), "utf8"));
  const ctx = await call("intake_save_rows", { execution_id: "x1", headers: head, rows });
  assert.ok(ctx.prompt && ctx.model);
  await call("intake_save_mapping", { execution_id: "x1", version: "v1", response: { error: "model down" } });
  const mapped = await one("select column_mapping, validation, status from uploads where id=$1", [upload]);
  console.log("fallback mapping", mapped.column_mapping);
  console.log("validation", mapped.validation.map((v) => v.message));
  assert.equal(mapped.status, "needs_confirmation");

  await call("analyze_start", { execution_id: "x2", user_id: a, upload_id: upload, mapping: mapped.column_mapping });
  console.log("import", await call("analyze_import", "x2"));
  const batches = (await db.query("select engine.classify_batches('x2') as r")).rows.map((r) => r.r);
  console.log("batches", batches.map((x) => x.items.length));
  const guess = (t) => /small|fit|large/i.test(t) ? "size_fit" : /crack|crush|torn|geela/i.test(t) ? "damaged_delivery" : /wrong|different colour|one of two|ghalat/i.test(t) ? "wrong_missing" : /stop|broken|stitch|toot/i.test(t) ? "defect_quality" : "change_of_mind";
  for (const batch of batches) {
    await call("classify_apply", { ...batch, version: "v2", response: reply({ results: batch.items.map((i) => ({ id: i.id, category: guess(`${i.reason}`), confidence: 0.9 })) }) });
  }
  const explain = await call("analyze_compute", "x2");
  console.log("findings", explain.input.findings.map((f) => f.title));
  await call("analyze_finish", { execution_id: "x2", version: "v1", response: reply({ explanations: explain.input.findings.map((f) => ({ id: f.id, text: "test" })) }) });
  const card = await one("select ref, score, factors from scorecards where user_id=$1 and party_type='rider' order by score nulls last limit 1", [a]);
  console.log("worst rider", card.ref, card.score);

  const finding = explain.input.findings[0].id;
  await call("investigate_start", { execution_id: "x3", user_id: a, finding_id: finding });
  assert.ok((await call("investigate_context", "x3")).input.records.length > 0);
  await call("investigate_save", { execution_id: "x3", version: "v1", response: reply({ summary: "s", message: "hello", recipient: "Vendor" }) });
  console.log("digest candidates", (await db.query("select engine.digest_candidates($1)", [a])).rowCount);

  // Orders file that agrees with every return except five whose SKU differs.
  await db.query("savepoint mismatch_check");
  await db.query(`insert into orders (user_id, upload_id, order_id, sku)
    select distinct on (order_id) user_id, upload_id, order_id,
      case when order_id in (select order_id from incidents where user_id=$1 and sku is not null order by order_id limit 5) then 'OTHER' else coalesce(sku, '') end
    from incidents where user_id=$1 and order_id is not null on conflict do nothing`, [a]);
  await db.query("select engine.compute($1)", [a]);
  const mismatch = await one("select title from findings where user_id=$1 and rule='data_mismatch'", [a]);
  assert.ok(mismatch, "a differing orders file must raise a data mismatch finding");
  console.log("mismatch", mismatch.title);
  await db.query("rollback to savepoint mismatch_check");

  // Plan limit: a second upload with new rows must be refused on Starter.
  const second = randomUUID();
  await db.query("insert into uploads (id, user_id, filename, file_path) values ($1,$2,'u.csv',$3)", [second, a, `${a}/u.csv`]);
  await call("intake_start", { execution_id: "x4", user_id: a, upload_id: second });
  await call("intake_save_rows", { execution_id: "x4", headers: head, rows: rows.map((r) => ({ ...r, "Order #": `${r["Order #"]}-B` })) });
  await call("intake_save_mapping", { execution_id: "x4", response: {} });
  await call("analyze_start", { execution_id: "x5", user_id: a, upload_id: second, mapping: mapped.column_mapping });
  await db.query("savepoint limit_check");
  await assert.rejects(call("analyze_import", "x5"), /Plan limit/);
  await db.query("rollback to savepoint limit_check");
  await call("record_error", { execution: { id: "x5", error: { message: "Plan limit reached: test" }, lastNodeExecuted: "Import rows" }, workflow: { name: "RS 2 Analyze" } });
  assert.equal((await one("select status from uploads where id=$1", [second])).status, "failed");

  // Isolation: signed in as each account through row level security.
  const as = async (id) => {
    await db.query("reset role");
    await db.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: id, role: "authenticated" })]);
    await db.query("set local role authenticated");
  };
  await as(b);
  for (const table of ["profiles", "uploads", "upload_rows", "incidents", "findings", "scorecards", "drafts", "analyses", "ai_runs", "jobs", "workflow_errors"]) {
    const n = Number((await one(`select count(*) n from ${table} where ${table === "profiles" ? "id" : "user_id"} = $1`, [a])).n);
    assert.equal(n, 0, `account B can read A's ${table}`);
  }
  const forbidden = async (sql, label) => {
    await db.query("savepoint s");
    await assert.rejects(db.query(sql), label);
    await db.query("rollback to savepoint s");
  };
  await forbidden("update profiles set role = 'owner'", "role must not be writable");
  await forbidden("update profiles set plan = 'growth'", "plan must not be writable");
  await forbidden("select engine.compute(auth.uid())", "engine must be closed");
  await forbidden("select admin_overview()", "admin is owner only");

  await as(a);
  const dash = (await one("select dashboard_data() d")).d;
  console.log("dashboard totals", dash.totals);
  const draft = await one("select id, message from drafts limit 1");
  await db.query("select decide_draft($1,'approved',$2,null)", [draft.id, draft.message + " (edited)"]);
  await db.query("select change_plan('growth')");
  console.log("usage", (await one("select usage_summary() u")).u);
  console.log("\nALL CHECKS PASSED");
} catch (error) {
  console.error("FAILED:", error.message, error.where ?? "");
  process.exitCode = 1;
} finally {
  await db.query("rollback");
  await db.end();
}

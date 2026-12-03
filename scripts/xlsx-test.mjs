// Live check of an Excel upload with two classification batches (40 rows).
// Uses a temporary user and a temporary n8n webhook that serves the file; both are removed.
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import pg from "pg";
import { loadEnv, pgConfig } from "./env.mjs";

const env = loadEnv();
const { baseUrl } = JSON.parse(readFileSync(new URL("../n8n/config.json", import.meta.url), "utf8"));
const db = new pg.Client(pgConfig(env.DIRECT_URL));
await db.connect();
const one = async (sql, p) => (await db.query(sql, p)).rows[0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const api = async (path, method = "GET", body) => {
  const res = await fetch(`${baseUrl}/api/v1${path}`, { method, headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "Content-Type": "application/json" }, body: body && JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${await res.text()}`);
  return res.json();
};

const split = (line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"'));
const lines = readFileSync(new URL("../public/sample/returns-sample.csv", import.meta.url), "utf8").trim().split(/\r?\n/);
const book = new ExcelJS.Workbook();
const sheet = book.addWorksheet("Returns");
const head = split(lines[0]).slice(0, 10);
sheet.addRow(head);
// Real Excel date cells in Excel's default short format, as a customer's file would have.
for (const line of lines.slice(1, 41)) {
  const cells = split(line).slice(0, head.length);
  cells[9] = new Date(`${cells[9]}T00:00:00Z`);
  sheet.addRow(cells).getCell(10).numFmt = "m/d/yy";
}
const intakeOnly = process.argv.includes("--intake-only");
const base64 = Buffer.from(await book.xlsx.writeBuffer()).toString("base64");

const hook = async (path, body) => {
  const res = await fetch(`${baseUrl}/webhook/${path}`, { method: "POST", headers: { "Content-Type": "application/json", "x-webhook-secret": env.WEBHOOK_SECRET }, body: JSON.stringify(body) });
  if (!res.ok) throw new Error(`${path} -> ${res.status}`);
};

const user = randomUUID();
const upload = randomUUID();
let temp;
try {
  const path = `returnsignal-temp-${randomUUID()}`;
  temp = (await api("/workflows", "POST", {
    name: "ReturnSignal TEMP test file",
    nodes: [
      { id: randomUUID(), name: "Get", type: "n8n-nodes-base.webhook", typeVersion: 2, position: [0, 0], webhookId: randomUUID(), parameters: { httpMethod: "GET", path, responseMode: "responseNode", options: {} } },
      { id: randomUUID(), name: "Text", type: "n8n-nodes-base.set", typeVersion: 3.4, position: [200, 0], parameters: { mode: "raw", jsonOutput: JSON.stringify({ data: base64 }), options: {} } },
      { id: randomUUID(), name: "To file", type: "n8n-nodes-base.convertToFile", typeVersion: 1.1, position: [400, 0], parameters: { operation: "toBinary", sourceProperty: "data", options: { fileName: "returns.xlsx" } } },
      { id: randomUUID(), name: "Send", type: "n8n-nodes-base.respondToWebhook", typeVersion: 1.1, position: [600, 0], parameters: { respondWith: "binary", options: {} } },
    ],
    connections: { Get: { main: [[{ node: "Text", type: "main", index: 0 }]] }, Text: { main: [[{ node: "To file", type: "main", index: 0 }]] }, "To file": { main: [[{ node: "Send", type: "main", index: 0 }]] } },
    settings: { executionOrder: "v1" },
  })).id;
  await api(`/workflows/${temp}/activate`, "POST");
  await sleep(3000);

  await db.query("insert into auth.users (id,email,instance_id,aud,role) values ($1,$2,'00000000-0000-0000-0000-000000000000','authenticated','authenticated')", [user, `e2e-${user.slice(0, 8)}@e2e.invalid`]);
  await db.query("insert into uploads (id,user_id,filename,file_path) values ($1,$2,'returns.xlsx',$3)", [upload, user, `${user}/returns.xlsx`]);
  const until = async (states, seconds) => {
    for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(4000)) {
      const u = await one("select * from uploads where id=$1", [upload]);
      if (states.includes(u.status)) return u;
    }
    throw new Error(`timed out waiting for ${states}`);
  };

  let started = Date.now();
  await hook("returnsignal-intake", { user_id: user, upload_id: upload, filename: "returns.xlsx", signed_url: `${baseUrl}/webhook/${path}` });
  const read = await until(["needs_confirmation", "failed"], 420);
  console.log("excel intake:", read.status, read.error ?? `${read.row_count} rows`, `${Math.round((Date.now() - started) / 1000)}s`);
  if (read.status === "failed") throw new Error("intake failed");
  console.log("mapping:", JSON.stringify(read.column_mapping));

  const dates = await one(`select count(*)::int total, count(engine.try_date(data->>'Return Date'))::int readable,
    min(data->>'Return Date') as example from upload_rows where upload_id=$1`, [upload]);
  console.log("dates:", dates);
  if (dates.readable !== dates.total) process.exitCode = 1;
  if (intakeOnly) throw new Error("stopped after intake (--intake-only)");

  started = Date.now();
  await hook("returnsignal-analyze", { user_id: user, upload_id: upload, mapping: read.column_mapping });
  const done = await until(["done", "failed"], 1500);
  console.log("analysis:", done.status, done.error ?? "", `${Math.round((Date.now() - started) / 1000)}s`);
  console.log(await one("select count(*)::int total, count(category)::int classified, count(*) filter (where needs_review)::int review from incidents where user_id=$1", [user]));
  console.log((await db.query("select title from findings where user_id=$1", [user])).rows.map((r) => r.title));
  if (done.status !== "done") process.exitCode = 1;
} catch (error) {
  console.log("FAILED:", error.message);
  process.exitCode = 1;
} finally {
  // Wait for any still-running job before removing the user it writes to.
  for (let i = 0; i < 100 && (await one("select 1 from jobs where user_id=$1 and status='running'", [user])); i++) await sleep(5000);
  await db.query("delete from auth.users where id=$1", [user]);
  if (temp) {
    await api(`/workflows/${temp}/deactivate`, "POST").catch(() => {});
    await api(`/workflows/${temp}`, "DELETE").catch((e) => console.log("temp workflow not removed:", e.message));
  }
  await db.end();
}

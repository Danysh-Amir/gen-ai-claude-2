// Builds the six ReturnSignal workflows, writes them to n8n/workflows/, and
// creates or updates them on the course n8n. Only workflows whose name starts
// with "ReturnSignal" are ever touched. Use --export to write files only.
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import pg from "pg";
import { loadEnv, pgConfig } from "./env.mjs";

const env = loadEnv();
const config = JSON.parse(readFileSync(new URL("../n8n/config.json", import.meta.url), "utf8"));
const cred = config.credentials;

// DeepSeek is used once its n8n credential ID is in n8n/config.json; OpenRouter otherwise.
const provider = cred.deepseek
  ? {
      url: "https://api.deepseek.com/chat/completions", type: "deepSeekApi", id: cred.deepseek, name: "RS DeepSeek",
      // Thinking mode is on by default and billed as output, so it is switched off to keep cost low.
      options: 'thinking: { type: "disabled" }, response_format: { type: "json_object" }, max_tokens: 8000',
      model: env.DEEPSEEK_MODEL || "deepseek-flash",
      // Peak list price per million tokens, so the numbers page does not understate cost.
      price: { input_per_m: 0.3, output_per_m: 1.2 },
    }
  : {
      url: "https://openrouter.ai/api/v1/chat/completions", type: "openRouterApi", id: cred.openrouter, name: "RS OpenRouter",
      options: 'usage: { include: true }, reasoning: { effort: "low" }, provider: { sort: "throughput" }',
      model: "openrouter/free",
    };

const uuid = (seed) => {
  const h = createHash("sha1").update(seed).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-a${h.slice(17, 20)}-${h.slice(20, 32)}`;
};

// ---- node helpers -----------------------------------------------------------
const node = (name, type, typeVersion, parameters, extra = {}) => ({ name, type, typeVersion, parameters, ...extra });

const webhook = (name, path, responseMode = "onReceived") =>
  node(name, "n8n-nodes-base.webhook", 2,
    { httpMethod: "POST", path, authentication: "headerAuth", responseMode, options: {} },
    { webhookId: uuid(path), credentials: { httpHeaderAuth: { id: cred.webhookAuth, name: "RS Webhook Auth" } } });

const sql = (name, query, params, extra = {}) =>
  node(name, "n8n-nodes-base.postgres", 2.5,
    { operation: "executeQuery", query, options: { queryReplacement: `={{ [ ${params} ] }}` } },
    { credentials: { postgres: { id: cred.postgres, name: "RS Postgres" } }, ...extra });

const condition = (expression) => ({
  conditions: {
    options: { caseSensitive: true, leftValue: "", typeValidation: "loose", version: 2 },
    conditions: [{ id: uuid(expression), leftValue: expression, rightValue: "", operator: { type: "boolean", operation: "true", singleValue: true } }],
    combinator: "and",
  },
  options: {},
});
const filter = (name, expression) => node(name, "n8n-nodes-base.filter", 2.2, condition(expression));
const when = (name, expression) => node(name, "n8n-nodes-base.if", 2.2, condition(expression));
const shape = (name, expression) => node(name, "n8n-nodes-base.set", 3.4, { mode: "raw", jsonOutput: expression, options: {} });

const model = (name, body, { tolerant = false, parallel = false } = {}) =>
  node(name, "n8n-nodes-base.httpRequest", 4.2, {
    method: "POST",
    url: provider.url,
    authentication: "predefinedCredentialType",
    nodeCredentialType: provider.type,
    sendBody: true,
    specifyBody: "json",
    jsonBody: body,
    // Several batches are sent at once, five per second at most, to stay inside rate limits.
    options: { timeout: 120000, ...(parallel ? { batching: { batch: { batchSize: 5, batchInterval: 1000 } } } : {}) },
  }, {
    credentials: { [provider.type]: { id: provider.id, name: provider.name } },
    retryOnFail: true, maxTries: 3, waitBetweenTries: 5000,
    ...(tolerant ? { onError: "continueRegularOutput" } : {}),
  });

const chat = (ctx, user, modelExpr = `${ctx}.model`) =>
  `={{ JSON.stringify({ model: ${modelExpr}, temperature: 0, ${provider.options}, messages: [ { role: "system", content: ${ctx}.prompt }, { role: "user", content: JSON.stringify(${user}) } ] }) }}`;

/** links: [from, to] or [from, to, outputIndex] */
function workflow(name, nodes, links, settings = {}) {
  const connections = {};
  for (const [from, to, output = 0] of links) {
    const main = ((connections[from] ??= { main: [] }).main);
    while (main.length <= output) main.push([]);
    main[output].push({ node: to, type: "main", index: 0 });
  }
  const placed = nodes.map((n, i) => ({ id: uuid(name + n.name), position: [(i % 6) * 240, Math.floor(i / 6) * 200], ...n }));
  return { name, nodes: placed, connections, settings: { executionOrder: "v1", ...settings } };
}

// ---- workflows ---------------------------------------------------------------
function errorLogger() {
  return workflow("ReturnSignal RS 6 Error logger", [
    node("When a workflow fails", "n8n-nodes-base.errorTrigger", 1, {}),
    sql("Record failure", "select engine.record_error($1::jsonb) as r", "JSON.stringify($json)"),
  ], [["When a workflow fails", "Record failure"]]);
}

function classify() {
  // .item (not .first()) so each batch keeps its own prompt, records and owner.
  const ctx = '$("Load prompt").item.json.r';
  return workflow("ReturnSignal RS 3 Classify", [
    node("From analysis", "n8n-nodes-base.executeWorkflowTrigger", 1.1, { inputSource: "passthrough" }),
    shape("Analysis batch", '={{ JSON.stringify({ ...$json, source: "analysis" }) }}'),
    webhook("Test set request", "returnsignal-eval", "responseNode"),
    shape("Test batch", '={{ JSON.stringify({ source: "eval", items: $json.body.items, version: $json.body.version || "", model: $json.body.model || "" }) }}'),
    sql("Load prompt", "select engine.context('classify', $1::jsonb->>'version') || jsonb_build_object('payload', $1::jsonb) as r", "JSON.stringify($json)"),
    model("Classify with model", chat("$json.r", "{ records: $json.r.payload.items }", "$json.r.payload.model || $json.r.model"), { parallel: true }),
    when("Is a test run?", `={{ ${ctx}.payload.source === "eval" }}`),
    sql("Score test batch", "select engine.eval_result($1::jsonb) as r", `JSON.stringify({ items: ${ctx}.payload.items, version: ${ctx}.version, response: $json })`),
    node("Reply to test", "n8n-nodes-base.respondToWebhook", 1.1, { respondWith: "json", responseBody: "={{ JSON.stringify($json.r) }}", options: {} }),
    sql("Save categories", "select engine.classify_apply($1::jsonb) as r", `JSON.stringify({ user_id: ${ctx}.payload.user_id, upload_id: ${ctx}.payload.upload_id, items: ${ctx}.payload.items, version: ${ctx}.version, response: $json })`),
  ], [
    ["From analysis", "Analysis batch"], ["Analysis batch", "Load prompt"],
    ["Test set request", "Test batch"], ["Test batch", "Load prompt"],
    ["Load prompt", "Classify with model"], ["Classify with model", "Is a test run?"],
    ["Is a test run?", "Score test batch", 0], ["Score test batch", "Reply to test"],
    ["Is a test run?", "Save categories", 1],
  ]);
}

function intake(errorId) {
  const hook = '$("Upload received").first().json.body';
  return workflow("ReturnSignal RS 1 Intake", [
    webhook("Upload received", "returnsignal-intake"),
    sql("Start job", "select r from engine.intake_start($1::jsonb) as r", `JSON.stringify({ execution_id: $execution.id, user_id: $json.body.user_id, upload_id: $json.body.upload_id })`),
    filter("Caller owns upload", "={{ !!$json.r }}"),
    node("Download file", "n8n-nodes-base.httpRequest", 4.2, { url: `={{ ${hook}.signed_url }}`, options: { response: { response: { responseFormat: "file" } } } }, { retryOnFail: true, maxTries: 3, waitBetweenTries: 2000 }),
    when("Is Excel?", `={{ ${hook}.filename.toLowerCase().endsWith(".xlsx") }}`),
    node("Read Excel", "n8n-nodes-base.extractFromFile", 1, { operation: "xlsx", options: { headerRow: true, includeEmptyCells: true, rawData: false, readAsString: true } }, { alwaysOutputData: true }),
    node("Read CSV", "n8n-nodes-base.extractFromFile", 1, { operation: "csv", options: { headerRow: true, includeEmptyCells: true } }, { alwaysOutputData: true }),
    node("Collect rows", "n8n-nodes-base.aggregate", 1, { aggregate: "aggregateAllItemData", destinationFieldName: "rows", options: {} }),
    sql("Save rows", "select engine.intake_save_rows($1::jsonb) as r", `JSON.stringify({ execution_id: $execution.id, headers: [...new Set($json.rows.flatMap(r => Object.keys(r)))], rows: $json.rows.filter(r => Object.keys(r).length) })`),
    model("Map columns with model", chat("$json.r", "$json.r.input"), { tolerant: true }),
    sql("Save mapping", "select engine.intake_save_mapping($1::jsonb) as r", `JSON.stringify({ execution_id: $execution.id, version: $("Save rows").first().json.r.version, response: $json })`),
  ], [
    ["Upload received", "Start job"], ["Start job", "Caller owns upload"], ["Caller owns upload", "Download file"],
    ["Download file", "Is Excel?"], ["Is Excel?", "Read Excel", 0], ["Is Excel?", "Read CSV", 1],
    ["Read Excel", "Collect rows"], ["Read CSV", "Collect rows"], ["Collect rows", "Save rows"],
    ["Save rows", "Map columns with model"], ["Map columns with model", "Save mapping"],
  ], { errorWorkflow: errorId });
}

function analyze(errorId, classifyId) {
  return workflow("ReturnSignal RS 2 Analyze", [
    webhook("Mapping confirmed", "returnsignal-analyze"),
    sql("Start job", "select r from engine.analyze_start($1::jsonb) as r", `JSON.stringify({ execution_id: $execution.id, user_id: $json.body.user_id, upload_id: $json.body.upload_id, mapping: $json.body.mapping })`),
    filter("Caller owns upload", "={{ !!$json.r }}"),
    sql("Import rows", "select engine.analyze_import($1) as r", "$execution.id"),
    sql("Make batches", "select r from engine.classify_batches($1) as r", "$execution.id"),
    when("Anything to classify?", "={{ $json.r.has_batch }}"),
    shape("One batch", "={{ JSON.stringify($json.r) }}"),
    node("Classify batches", "n8n-nodes-base.executeWorkflow", 1.2, { workflowId: { __rl: true, mode: "id", value: classifyId }, mode: "once", options: { waitForSubWorkflow: true } }),
    sql("Score and find patterns", "select engine.analyze_compute($1) as r", "$execution.id", { executeOnce: true }),
    model("Explain findings", chat("$json.r", "$json.r.input"), { tolerant: true }),
    sql("Finish analysis", "select engine.analyze_finish($1::jsonb) as r", `JSON.stringify({ execution_id: $execution.id, version: $("Score and find patterns").first().json.r.version, response: $json })`),
  ], [
    ["Mapping confirmed", "Start job"], ["Start job", "Caller owns upload"], ["Caller owns upload", "Import rows"],
    ["Import rows", "Make batches"], ["Make batches", "Anything to classify?"],
    ["Anything to classify?", "One batch", 0], ["One batch", "Classify batches"], ["Classify batches", "Score and find patterns"],
    ["Anything to classify?", "Score and find patterns", 1],
    ["Score and find patterns", "Explain findings"], ["Explain findings", "Finish analysis"],
  ], { errorWorkflow: errorId });
}

function investigate(errorId) {
  const ctx = '$("Gather evidence").first().json.r';
  return workflow("ReturnSignal RS 4 Investigate", [
    webhook("Investigation requested", "returnsignal-investigate"),
    sql("Start job", "select r from engine.investigate_start($1::jsonb) as r", `JSON.stringify({ execution_id: $execution.id, user_id: $json.body.user_id, finding_id: $json.body.finding_id })`),
    filter("Caller owns finding", "={{ !!$json.r }}"),
    sql("Gather evidence", "select engine.investigate_context($1) as r", "$execution.id"),
    model("Write report", chat("$json.r", "$json.r.input")),
    sql("Queue draft for approval", "select engine.investigate_save($1::jsonb) as r", `JSON.stringify({ execution_id: $execution.id, version: ${ctx}.version, response: $json })`),
  ], [
    ["Investigation requested", "Start job"], ["Start job", "Caller owns finding"], ["Caller owns finding", "Gather evidence"],
    ["Gather evidence", "Write report"], ["Write report", "Queue draft for approval"],
  ], { errorWorkflow: errorId });
}

function digest(errorId) {
  const row = '$("Customers to summarise").item.json.r';
  return workflow("ReturnSignal RS 5 Weekly digest", [
    node("Mondays 09:00", "n8n-nodes-base.scheduleTrigger", 1.2, { rule: { interval: [{ field: "weeks", triggerAtDay: [1], triggerAtHour: 9 }] } }),
    shape("Scheduled run", '={{ JSON.stringify({ user_id: "", trigger: "schedule" }) }}'),
    webhook("Run now request", "returnsignal-digest"),
    shape("Manual run", '={{ JSON.stringify({ user_id: $json.body.user_id || "00000000-0000-0000-0000-000000000000", trigger: "requested" }) }}'),
    sql("Customers to summarise", "select r || jsonb_build_object('trigger', $2::text) as r from engine.digest_candidates($1) as r", "$json.user_id, $json.trigger"),
    filter("Has data", "={{ !!$json.r }}"),
    model("Summarise week", chat("$json.r", "$json.r.input"), { tolerant: true }),
    sql("Save digest", "select engine.digest_save($1::jsonb) as r", `JSON.stringify({ user_id: ${row}.user_id, input: ${row}.input, version: ${row}.version, trigger: ${row}.trigger, response: $json })`),
    node("Every hour", "n8n-nodes-base.scheduleTrigger", 1.2, { rule: { interval: [{ field: "hours", hoursInterval: 1 }] } }),
    sql("Stop stuck runs", "select engine.sweep_stuck() as r", "", {}),
  ], [
    ["Mondays 09:00", "Scheduled run"], ["Scheduled run", "Customers to summarise"],
    ["Run now request", "Manual run"], ["Manual run", "Customers to summarise"],
    ["Customers to summarise", "Has data"], ["Has data", "Summarise week"], ["Summarise week", "Save digest"],
    ["Every hour", "Stop stuck runs"],
  ], { errorWorkflow: errorId, timezone: "Asia/Karachi" });
}

// ---- deploy ------------------------------------------------------------------
const exportOnly = process.argv.includes("--export");
const out = new URL("../n8n/workflows/", import.meta.url);
mkdirSync(out, { recursive: true });

async function api(path, method = "GET", body) {
  const res = await fetch(`${config.baseUrl}/api/v1${path}`, {
    method,
    headers: { "X-N8N-API-KEY": env.N8N_API_KEY, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text.slice(0, 400)}`);
  return text ? JSON.parse(text) : {};
}

const existing = exportOnly ? [] : (await api("/workflows?limit=200")).data;

async function deploy(file, definition) {
  // sql nodes with no parameters must not send an empty replacement list.
  for (const n of definition.nodes) {
    if (n.parameters.options?.queryReplacement === "={{ [  ] }}") delete n.parameters.options.queryReplacement;
  }
  writeFileSync(new URL(file, out), JSON.stringify(definition, null, 2) + "\n");
  if (exportOnly) return `exported-${file}`;
  const found = existing.find((w) => w.name === definition.name);
  if (found) await api(`/workflows/${found.id}/deactivate`, "POST").catch(() => {});
  const saved = found
    ? await api(`/workflows/${found.id}`, "PUT", definition)
    : await api("/workflows", "POST", definition);
  await api(`/workflows/${saved.id}/activate`, "POST");
  console.log(found ? "updated" : "created", definition.name, saved.id);
  return saved.id;
}

const errorId = await deploy("rs6-error-logger.json", errorLogger());
const classifyId = await deploy("rs3-classify.json", classify());
await deploy("rs1-intake.json", intake(errorId));
await deploy("rs2-analyze.json", analyze(errorId, classifyId));
await deploy("rs4-investigate.json", investigate(errorId));
await deploy("rs5-weekly-digest.json", digest(errorId));

// The model name lives in the database, so it has to change together with the provider.
if (!exportOnly) {
  const db = new pg.Client(pgConfig(env.DIRECT_URL));
  await db.connect();
  const current = (await db.query("select value #>> '{}' as v from public.app_settings where key = 'model'")).rows[0].v;
  const fits = current.startsWith("deepseek-") === (provider.type === "deepSeekApi");
  if (!fits) {
    await db.query("update public.app_settings set value = to_jsonb($1::text) where key = 'model'", [provider.model]);
    if (provider.price) await db.query("update public.app_settings set value = $1::jsonb where key = 'reference_price'", [JSON.stringify(provider.price)]);
    console.log("model setting changed to", provider.model);
  }
  await db.end();
}

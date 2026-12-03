// Smoke test: webhook auth, then one real classification through RS 3.
import { readFileSync } from "node:fs";
import { loadEnv } from "./env.mjs";

const env = loadEnv();
const { baseUrl } = JSON.parse(readFileSync(new URL("../n8n/config.json", import.meta.url), "utf8"));
const body = JSON.stringify({ version: "v2", items: [
  { id: "a", reason: "Arrived cracked", notes: "", product: "Mug set" },
  { id: "b", reason: "size bara hai", notes: "", product: "Tee" },
] });
const call = (secret) => fetch(`${baseUrl}/webhook/returnsignal-eval`, { method: "POST", headers: { "Content-Type": "application/json", ...(secret ? { "x-webhook-secret": secret } : {}) }, body });

console.log("no secret ->", (await call()).status);
console.log("wrong secret ->", (await call("nope")).status);
const res = await call(env.WEBHOOK_SECRET);
console.log("with secret ->", res.status, (await res.text()).slice(0, 900));

const api = async (path) => (await fetch(`${baseUrl}/api/v1${path}`, { headers: { "X-N8N-API-KEY": env.N8N_API_KEY } })).json();
const runs = await api("/executions?limit=4&includeData=true");
for (const run of runs.data ?? []) {
  const error = run.data?.resultData?.error;
  if (error) console.log("execution", run.id, run.workflowId, run.data.resultData.lastNodeExecuted, "->", error.message, error.description ?? "");
}

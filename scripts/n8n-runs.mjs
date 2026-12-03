// Lists recent executions of the ReturnSignal workflows with timings and errors.
// --cleanup removes leftover "ReturnSignal TEMP" workflows.
import { readFileSync } from "node:fs";
import { loadEnv } from "./env.mjs";

const env = loadEnv();
const { baseUrl } = JSON.parse(readFileSync(new URL("../n8n/config.json", import.meta.url), "utf8"));
const api = async (path, method = "GET") => {
  const res = await fetch(`${baseUrl}/api/v1${path}`, { method, headers: { "X-N8N-API-KEY": env.N8N_API_KEY } });
  return { status: res.status, body: await res.json().catch(() => ({})) };
};

const workflows = (await api("/workflows?limit=200")).body.data.filter((w) => w.name.startsWith("ReturnSignal"));
if (process.argv.includes("--cleanup")) {
  for (const w of workflows.filter((x) => x.name.startsWith("ReturnSignal TEMP"))) {
    await api(`/workflows/${w.id}/deactivate`, "POST");
    const gone = await api(`/workflows/${w.id}`, "DELETE");
    console.log("remove", w.id, gone.status, gone.body.message ?? "");
  }
}
const names = new Map(workflows.map((w) => [w.id, w.name.replace("ReturnSignal ", "")]));
const runs = (await api("/executions?limit=25&includeData=true")).body.data.filter((r) => names.has(r.workflowId));
for (const r of runs.slice(0, 16)) {
  const data = r.data?.resultData;
  const seconds = r.stoppedAt ? Math.round((new Date(r.stoppedAt) - new Date(r.startedAt)) / 1000) : "running";
  const nodes = Object.entries(data?.runData ?? {}).map(([n, v]) => `${n}(${v.length}x ${Math.round(v.reduce((s, x) => s + x.executionTime, 0) / 1000)}s)`);
  console.log(r.id, names.get(r.workflowId), r.status, `${seconds}s`, data?.error ? `ERR ${data.lastNodeExecuted}: ${data.error.message}` : "");
  console.log("    ", nodes.join(" > "));
}

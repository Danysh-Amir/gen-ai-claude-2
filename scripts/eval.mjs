// Runs eval/testset.csv through the product's own classification workflow (RS 3)
// once per prompt version, then writes eval/results.xlsx.
// Usage: node scripts/eval.mjs [v1 v2]   Optional: --model <openrouter model id>
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";
import { loadEnv } from "./env.mjs";

const env = loadEnv();
const { baseUrl } = JSON.parse(readFileSync(new URL("../n8n/config.json", import.meta.url), "utf8"));
const args = process.argv.slice(2);
const model = args.includes("--model") ? args.splice(args.indexOf("--model"), 2)[1] : "";
const versions = args.length ? args : ["v1", "v2"];

const split = (line) => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)].map((m) => m[1].replace(/^"|"$/g, "").replace(/""/g, '"'));
const [head, ...lines] = readFileSync(new URL("../eval/testset.csv", import.meta.url), "utf8").trim().split(/\r?\n/);
const cases = lines.map((l) => Object.fromEntries(split(head).filter(Boolean).map((h, i) => [h, split(l)[i] ?? ""])));

async function classify(version, batch) {
  const res = await fetch(`${baseUrl}/webhook/returnsignal-eval`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-webhook-secret": env.WEBHOOK_SECRET },
    body: JSON.stringify({ version, model, items: batch.map((c) => ({ id: c.id, reason: c.reason || null, notes: c.notes || null, product: c.product || null })) }),
    signal: AbortSignal.timeout(420000),
  });
  if (!res.ok) throw new Error(`classification workflow returned ${res.status}`);
  return res.json();
}

async function withRetry(version, batch) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await classify(version, batch);
    } catch (error) {
      console.log(`   ${version}: attempt ${attempt} failed (${error.cause?.code ?? error.message})`);
      if (attempt === 5) throw error;
      await new Promise((r) => setTimeout(r, attempt * 20000));
    }
  }
}

const runs = [];
for (const version of versions) {
  const answers = new Map();
  const used = new Set();
  let input = 0, output = 0;
  for (let i = 0; i < cases.length; i += 15) {
    const reply = await withRetry(version, cases.slice(i, i + 15));
    used.add(reply.model);
    input += reply.usage?.prompt_tokens ?? 0;
    output += reply.usage?.completion_tokens ?? 0;
    for (const r of reply.results) answers.set(r.id, r);
  }
  const rows = cases.map((c) => {
    const a = answers.get(c.id) ?? {};
    const categoryOk = a.category === c.expected_category;
    const reviewOk = !!a.needs_review === (c.expected_review === "yes");
    const suspiciousOk = !!a.suspicious === (c.expected_suspicious === "yes");
    const why = [!categoryOk && "category", !reviewOk && "review flag", !suspiciousOk && "injection flag"].filter(Boolean).join(", ");
    return { ...c, actual_category: a.category ?? "none", confidence: a.confidence ?? null, actual_review: a.needs_review ? "yes" : "no", actual_suspicious: a.suspicious ? "yes" : "no", pass: !why, failed_on: why, rationale: a.rationale ?? "" };
  });
  const passed = rows.filter((r) => r.pass).length;
  runs.push({ version, rows, passed, category: rows.filter((r) => r.actual_category === r.expected_category).length, models: [...used].join(", "), input, output });
  console.log(`${version}: ${passed}/${rows.length} pass (${Math.round((passed / rows.length) * 100)}%), category correct ${runs.at(-1).category}, model ${[...used].join(", ")}`);
  rows.filter((r) => !r.pass).forEach((r) => console.log(`   ${r.id} ${r.case}: expected ${r.expected_category}, got ${r.actual_category} (${r.failed_on})`));
}

const book = new ExcelJS.Workbook();
const summary = book.addWorksheet("Summary");
summary.addRow(["Prompt version", "Passed", "Cases", "Pass rate", "Category correct", "Model(s) that answered", "Input tokens", "Output tokens", "Run at"]);
for (const r of runs) summary.addRow([r.version, r.passed, r.rows.length, r.passed / r.rows.length, r.category, r.models, r.input, r.output, new Date().toISOString()]);
summary.getColumn(4).numFmt = "0%";
summary.columns.forEach((c) => (c.width = 20));
for (const r of runs) {
  const sheet = book.addWorksheet(`Cases ${r.version}`);
  const keys = Object.keys(r.rows[0]);
  sheet.addRow(keys);
  r.rows.forEach((row) => sheet.addRow(keys.map((k) => (k === "pass" ? (row[k] ? "PASS" : "FAIL") : row[k]))));
  sheet.columns.forEach((c) => (c.width = 18));
}
book.worksheets.forEach((s) => (s.getRow(1).font = { bold: true }));
const name = process.env.EVAL_OUT || "results.xlsx";
await book.xlsx.writeFile(fileURLToPath(new URL(`../eval/${name}`, import.meta.url)));
console.log("written eval/" + name);

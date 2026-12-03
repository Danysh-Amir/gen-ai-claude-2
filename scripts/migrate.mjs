// Applies supabase/migrations/*.sql in order, once each, using DIRECT_URL.
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";
import { loadEnv, pgConfig } from "./env.mjs";

const env = loadEnv();
const dir = new URL("../supabase/migrations/", import.meta.url);
const client = new pg.Client(pgConfig(env.DIRECT_URL));
await client.connect();
await client.query("create schema if not exists engine");
await client.query("create table if not exists engine.migrations (name text primary key, applied_at timestamptz default now())");

// `--redo 0004` re-runs a file made only of "create or replace" statements.
const redo = process.argv.includes("--redo") ? process.argv[process.argv.indexOf("--redo") + 1] : null;
if (redo) await client.query("delete from engine.migrations where name like $1", [`${redo}%`]);

for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
  const done = await client.query("select 1 from engine.migrations where name = $1", [name]);
  if (done.rowCount) continue;
  const sql = readFileSync(new URL(name, dir), "utf8");
  try {
    await client.query("begin");
    await client.query(sql);
    await client.query("insert into engine.migrations (name) values ($1)", [name]);
    await client.query("commit");
    console.log("applied", name);
  } catch (error) {
    await client.query("rollback");
    console.error("failed", name, error.message, error.position ? `at char ${error.position}` : "");
    process.exitCode = 1;
    break;
  }
}
await client.end();

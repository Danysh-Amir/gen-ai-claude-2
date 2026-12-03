// Read-only snapshot: uploads in progress, recent model calls, and failures.
import pg from "pg";
import { loadEnv, pgConfig } from "./env.mjs";

const db = new pg.Client(pgConfig(loadEnv().DIRECT_URL));
await db.connect();
const show = async (title, sql) => {
  console.log(`--- ${title}`);
  console.table((await db.query(sql)).rows);
};
await show("recent uploads", `select u.status, u.row_count, u.imported_count,
  (select count(category)::int from incidents i where i.upload_id = u.id) as classified, left(u.error, 80) as error
  from uploads u order by u.created_at desc limit 5`);
await show("recent model calls", `select workflow, left(model, 40) as model, input_tokens, output_tokens, status,
  to_char(created_at, 'HH24:MI:SS') as at from ai_runs order by created_at desc limit 8`);
await show("accounts", `select regexp_replace(email, '^(.{3}).*@', '\\1***@') as email, plan, role from profiles order by created_at`);
await show("recent failures", `select source, node, left(message, 90) as message from workflow_errors order by created_at desc limit 5`);
await db.end();

// Loads .env (read only) into process.env for local scripts.
import { readFileSync } from "node:fs";

export function loadEnv(path = new URL("../.env", import.meta.url)) {
  const text = readFileSync(path, "utf8").replace(/^﻿/, "");
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    const value = match[2].trim().replace(/^"(.*)"$/, "$1");
    if (!(match[1] in process.env)) process.env[match[1]] = value;
  }
  return process.env;
}

/** Postgres config parsed by hand so special characters in the password survive. */
export function pgConfig(url) {
  const m = url.match(/^postgres(?:ql)?:\/\/([^:]+):(.*)@([^@/:]+):(\d+)\/([^?]+)/);
  if (!m) throw new Error("DIRECT_URL is not a postgres connection string");
  return {
    user: m[1],
    password: m[2],
    host: m[3],
    port: Number(m[4]),
    database: m[5],
    ssl: { rejectUnauthorized: false },
  };
}

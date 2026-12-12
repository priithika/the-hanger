import type { PoolConfig } from "pg";
import { SUPABASE_ROOT_CA } from "./supabase-ca";

const SUPABASE_HOST = /\.supabase\.(co|com)$/i;
// URL params that would override the TLS settings below (pg lets URL params win
// over explicit config), plus pooler hints meant for other drivers.
const STRIPPED_PARAMS = new Set(["uselibpqcompat", "pgbouncer", "connection_limit"]);

/**
 * Builds the node-postgres pool config from a connection string.
 * Supabase hosts get verified TLS against the pinned Supabase root CA, so the
 * connection is encrypted AND the server is authenticated. Other hosts (local
 * dev, CI) use the URL as-is.
 */
export function pgPoolConfig(raw: string | undefined = process.env.DATABASE_URL): PoolConfig {
  if (!raw) return {};
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { connectionString: raw };
  }
  if (!SUPABASE_HOST.test(url.hostname)) return { connectionString: raw };

  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith("ssl") || STRIPPED_PARAMS.has(key)) url.searchParams.delete(key);
  }
  return {
    connectionString: url.toString(),
    ssl: { ca: SUPABASE_ROOT_CA, rejectUnauthorized: true },
    // Serverless instances stay small; Supavisor (transaction mode) multiplexes.
    max: 5,
    idleTimeoutMillis: 10_000,
  };
}

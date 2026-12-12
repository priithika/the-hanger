import { Client } from "pg";
import { describe, expect, it } from "vitest";
import { pgPoolConfig } from "@/lib/db-config";
import { SUPABASE_ROOT_CA } from "@/lib/supabase-ca";

const POOLER =
  "postgresql://hanger_app.abcdefghijklmnopqrst:secret@aws-1-ap-south-1.pooler.supabase.com:6543/postgres";

describe("pgPoolConfig", () => {
  it("leaves local URLs untouched", () => {
    const url = "postgresql://postgres:postgres@localhost:5432/hanger?schema=public";
    expect(pgPoolConfig(url)).toEqual({ connectionString: url });
  });

  it("pins the Supabase CA and strips URL TLS overrides", () => {
    const cfg = pgPoolConfig(`${POOLER}?sslmode=require&pgbouncer=true&connection_limit=1`);
    expect(cfg.connectionString).toBe(POOLER);
    expect(cfg.ssl).toEqual({ ca: SUPABASE_ROOT_CA, rejectUnauthorized: true });
  });

  it("survives pg's URL-over-config merge", () => {
    const client = new Client(pgPoolConfig(`${POOLER}?sslmode=no-verify`));
    const params = (client as unknown as { connectionParameters: { ssl: unknown; host: string; port: number } })
      .connectionParameters;
    expect(params.ssl).toEqual({ ca: SUPABASE_ROOT_CA, rejectUnauthorized: true });
    expect(params.host).toBe("aws-1-ap-south-1.pooler.supabase.com");
    expect(params.port).toBe(6543);
  });

  it("returns an empty config when unset", () => {
    expect(pgPoolConfig("")).toEqual({});
  });
});

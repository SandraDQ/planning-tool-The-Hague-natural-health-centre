import "server-only";
// Pilot storage (D60): one Postgres row holds the whole store as JSON, with a version
// number for optimistic locking across server instances. Lives in its own schema "pilot",
// which the Supabase API (PostgREST) does not expose; only this server reaches it.

import { Pool, type PoolClient } from "pg";

const HISTORY_KEEP = 100;

const POOL_KEY = Symbol.for("thnhc.pilot.pool");
type WithPool = typeof globalThis & { [POOL_KEY]?: { pool: Pool; ready: Promise<void> } };

function connectionConfig() {
  const raw = process.env.PILOT_DATABASE_URL ?? "";
  const url = new URL(raw);
  // We set TLS ourselves; an sslmode in the URL would override it.
  for (const k of ["sslmode", "sslrootcert", "sslcert", "sslkey"]) url.searchParams.delete(k);
  const local = url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "";
  const ca = process.env.PILOT_DATABASE_CA?.replace(/\\n/g, "\n");
  return {
    connectionString: url.toString(),
    // Always encrypted off this machine. With PILOT_DATABASE_CA (Supabase → Database →
    // SSL certificate) the server certificate is verified too.
    ssl: local ? undefined : ca ? { ca, rejectUnauthorized: true } : { rejectUnauthorized: false },
    max: 3,
    idleTimeoutMillis: 10_000,
    connectionTimeoutMillis: 10_000,
  };
}

const SCHEMA = `
create schema if not exists pilot;
create table if not exists pilot.state (
  id smallint primary key check (id = 1),
  version bigint not null,
  data jsonb not null,
  updated_at timestamptz not null default now()
);
create table if not exists pilot.files (
  id text primary key,
  data bytea not null,
  created_at timestamptz not null default now()
);
create table if not exists pilot.history (
  version bigint primary key,
  data jsonb not null,
  saved_at timestamptz not null default now()
);
alter table pilot.state enable row level security;
alter table pilot.files enable row level security;
alter table pilot.history enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    execute 'revoke all on schema pilot from anon, authenticated';
    execute 'revoke all on all tables in schema pilot from anon, authenticated';
  end if;
end $$;
`;

function pool(): { pool: Pool; ready: Promise<void> } {
  const g = globalThis as WithPool;
  if (!g[POOL_KEY]) {
    const p = new Pool(connectionConfig());
    p.on("error", (err) => console.error("[pilot] database pool error:", err.name, (err as { code?: string }).code ?? ""));
    const ready = p.query(SCHEMA).then(() => undefined);
    ready.catch(() => {
      delete (globalThis as WithPool)[POOL_KEY];
    });
    g[POOL_KEY] = { pool: p, ready };
  }
  return g[POOL_KEY]!;
}

async function db(): Promise<Pool> {
  const { pool: p, ready } = pool();
  await ready;
  return p;
}

export async function readVersion(): Promise<number | null> {
  const r = await (await db()).query<{ version: string }>("select version from pilot.state where id = 1");
  return r.rowCount ? Number(r.rows[0].version) : null;
}

export async function readSnapshot(): Promise<{ version: number; json: string; files: Record<string, Uint8Array> } | null> {
  const p = await db();
  const r = await p.query<{ version: string; data: string }>("select version, data::text as data from pilot.state where id = 1");
  if (!r.rowCount) return null;
  const f = await p.query<{ id: string; data: Buffer }>("select id, data from pilot.files");
  const files: Record<string, Uint8Array> = {};
  for (const row of f.rows) files[row.id] = new Uint8Array(row.data);
  return { version: Number(r.rows[0].version), json: r.rows[0].data, files };
}

/** Writes the first snapshot if there is none yet (another instance may win; that is fine). */
export async function initSnapshot(json: string): Promise<void> {
  await (await db()).query("insert into pilot.state (id, version, data) values (1, 1, $1::jsonb) on conflict (id) do nothing", [json]);
}

/**
 * Saves a new snapshot when the stored version is still `expected`. Returns the new version,
 * or null when another instance saved first (the caller reloads and tries again).
 */
export async function writeSnapshot(
  expected: number,
  json: string,
  files: { add: Record<string, Uint8Array>; remove: string[] },
): Promise<number | null> {
  const client: PoolClient = await (await db()).connect();
  try {
    await client.query("begin");
    const r = await client.query<{ version: string }>(
      "update pilot.state set data = $1::jsonb, version = version + 1, updated_at = now() where id = 1 and version = $2 returning version",
      [json, expected],
    );
    if (!r.rowCount) {
      await client.query("rollback");
      return null;
    }
    const version = Number(r.rows[0].version);
    for (const [id, data] of Object.entries(files.add)) {
      await client.query("insert into pilot.files (id, data) values ($1, $2) on conflict (id) do update set data = excluded.data", [id, Buffer.from(data)]);
    }
    if (files.remove.length) await client.query("delete from pilot.files where id = any($1::text[])", [files.remove]);
    await client.query("insert into pilot.history (version, data) values ($1, $2::jsonb) on conflict (version) do nothing", [version, json]);
    await client.query("delete from pilot.history where version <= $1", [version - HISTORY_KEEP]);
    await client.query("commit");
    return version;
  } catch (err) {
    await client.query("rollback").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

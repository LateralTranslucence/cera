/**
 * Test database: PGlite (Postgres in-process, no Docker) with the bits of
 * Supabase the migrations rely on, plus a fake Supabase client that runs the
 * same queries the real one would send, as a given role.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import type { SupabaseClient } from '@supabase/supabase-js';

const MIGRATIONS = join(import.meta.dirname, '..', '..', 'supabase', 'migrations');

/** Minimal stand-ins for what Supabase provisions before user migrations run. */
const SUPABASE_STUB = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;

  create schema auth;
  create table auth.users (id uuid primary key, email text, raw_app_meta_data jsonb not null default '{}'::jsonb);
  create function auth.jwt() returns jsonb language sql stable as $$
    select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb
  $$;
  grant usage on schema auth to anon, authenticated, service_role;

  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null, public boolean not null default false,
    file_size_limit bigint, allowed_mime_types text[]
  );
  -- Storage's objects table, as far as the media cleanup reads it.
  create table storage.objects (
    id uuid primary key default gen_random_uuid(), bucket_id text not null, name text not null,
    created_at timestamptz not null default now()
  );
  grant usage on schema storage to service_role;
  grant select on storage.buckets to service_role;
  grant select on storage.objects to service_role;

  grant usage on schema public to anon, authenticated, service_role;
  alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
  alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
`;

/**
 * A database with every migration applied. `before` runs just ahead of the
 * migrations whose file names contain its keys, to set up what an upgrade finds.
 */
export async function createTestDb(options: { before?: Record<string, (db: PGlite) => Promise<void>> } = {}): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(SUPABASE_STUB);
  for (const file of readdirSync(MIGRATIONS).filter((fileName) => fileName.endsWith('.sql')).sort()) {
    for (const [name, prepare] of Object.entries(options.before ?? {})) {
      if (file.includes(name)) await prepare(db);
    }
    await db.exec(readFileSync(join(MIGRATIONS, file), 'utf8'));
  }
  return db;
}

/** An account with this role on a site: the default site, unless one is named. */
export async function addUser(db: PGlite, role: 'admin' | 'editor' | 'author' | 'viewer' | null, site?: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.query('insert into auth.users (id, raw_app_meta_data) values ($1, $2)', [id, {}]);
  if (role) await addMember(db, id, role, site);
  return id;
}

/** Gives an account a role on a site: the default site, unless one is named. */
export async function addMember(db: PGlite, user: string, role: 'admin' | 'editor' | 'author' | 'viewer', site?: string): Promise<void> {
  await db.query(
    `insert into public.cera_members (site_id, user_id, role) values (coalesce($1::uuid, (select id from public.cera_sites where is_default)), $2, $3)
     on conflict (site_id, user_id) do update set role = excluded.role`,
    [site ?? null, user, role],
  );
}

/** An account that is an admin of every site. */
export async function addNetworkAdmin(db: PGlite): Promise<string> {
  const id = crypto.randomUUID();
  await db.query('insert into auth.users (id, raw_app_meta_data) values ($1, $2)', [id, { cera_network_admin: true }]);
  return id;
}

/** Another site in the install. Returns its id. */
export async function addSite(db: PGlite, key: string, options: { pathPrefix?: string } = {}): Promise<string> {
  const result = await db.query<{ id: string }>('insert into public.cera_sites (key, name, path_prefix) values ($1, $1, $2) returning id', [key, options.pathPrefix ?? null]);
  return result.rows[0]!.id;
}

export type DbRole = 'anon' | 'authenticated' | 'service_role';

/** Runs `sql` as `role`, with JWT claims visible to auth.jwt(). */
export async function queryAs<Row = Record<string, unknown>>(
  db: PGlite,
  role: DbRole,
  sql: string,
  params: unknown[] = [],
  claims: Record<string, unknown> = {},
): Promise<Row[]> {
  return db.transaction(async (transaction) => {
    await transaction.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims)]);
    await transaction.exec(`set local role ${role}`);
    const result = await transaction.query<Row>(sql, params);
    return result.rows;
  });
}

type PgError = { code?: string; message: string };

function toError(error: unknown): PgError {
  const databaseError = error as { code?: string; message?: string };
  return { code: databaseError.code, message: databaseError.message ?? String(error) };
}

/**
 * The subset of supabase-js the Cera Supabase module uses:
 *   from(t).select(cols).eq(c, v)….maybeSingle()
 *   from(t).select(cols).in(c, vs).ilike(c, p).lt(c, v).order(c, { ascending }).limit(n)
 *   rpc(fn, namedArgs)
 *   storage.from(bucket).createSignedUploadUrl / info / remove
 *
 * `objects` stands in for the cera-media bucket: tests add what a browser
 * would have uploaded, and see what the code deleted.
 */
export function fakeSupabase(
  db: PGlite,
  role: DbRole,
  claims: Record<string, unknown> = {},
  objects: Map<string, FakeObject> = new Map(),
): SupabaseClient {
  const from = (table: string) => {
    let columns = '*';
    let orderBy = '';
    let limit = '';
    // [column, value, operator]: `=` for eq, `= any` for in (value is an array), `ilike` for ilike, `<` for lt.
    const filters: Array<[string, unknown, 'eq' | 'in' | 'ilike' | 'lt']> = [];
    const operators = { eq: '=', ilike: 'ilike', lt: '<' } as const;
    const condition = ([column, , operator]: (typeof filters)[number], i: number) =>
      operator === 'in' ? `${column}::text = any($${i + 1}::text[])` : `${column} ${operators[operator]} $${i + 1}`;
    const run = async (single: boolean) => {
      const where = filters.length ? ` where ${filters.map(condition).join(' and ')}` : '';
      try {
        const rows = await queryAs(db, role, `select ${columns} from public.${table}${where}${orderBy}${limit}`, filters.map(([, value]) => value), claims);
        if (single && rows.length > 1) return { data: null, error: { code: 'PGRST116', message: 'multiple rows' } };
        return { data: single ? (rows[0] ?? null) : rows, error: null };
      } catch (error) {
        return { data: null, error: toError(error) };
      }
    };
    const builder = {
      select(columnList: string) {
        columns = columnList;
        return builder;
      },
      eq(column: string, value: unknown) {
        filters.push([column, value, 'eq']);
        return builder;
      },
      in(column: string, values: unknown[]) {
        filters.push([column, values, 'in']);
        return builder;
      },
      ilike(column: string, pattern: string) {
        filters.push([column, pattern, 'ilike']);
        return builder;
      },
      lt(column: string, value: unknown) {
        filters.push([column, value, 'lt']);
        return builder;
      },
      order(column: string, options: { ascending?: boolean } = {}) {
        orderBy = ` order by ${column} ${options.ascending === false ? 'desc' : 'asc'}`;
        return builder;
      },
      limit(maxRows: number) {
        limit = ` limit ${Number(maxRows)}`;
        return builder;
      },
      /** insert … on conflict (onConflict) do update, as supabase-js sends it. */
      async upsert(values: Record<string, unknown>, options: { onConflict: string }) {
        const names = Object.keys(values);
        const keys = options.onConflict.split(',').map((name) => name.trim());
        const updates = names.filter((name) => !keys.includes(name)).map((name) => `${name} = excluded.${name}`);
        const sql = `insert into public.${table} (${names.join(', ')}) values (${names.map((_, i) => `$${i + 1}`).join(', ')}) on conflict (${keys.join(', ')}) do ${updates.length ? `update set ${updates.join(', ')}` : 'nothing'}`;
        try {
          await queryAs(db, role, sql, names.map((name) => values[name]), claims);
          return { data: null, error: null };
        } catch (error) {
          return { data: null, error: toError(error) };
        }
      },
      maybeSingle: () => run(true),
      then: (resolve: (value: unknown) => unknown, reject: (error: unknown) => unknown) => run(false).then(resolve, reject),
    };
    return builder;
  };

  const rpc = async (functionName: string, parameters: Record<string, unknown> = {}) => {
    const keys = Object.keys(parameters);
    const call = `public.${functionName}(${keys.map((key, i) => `${key} => $${i + 1}`).join(', ')})`;
    // Functions that return rows come back as a JSON array, as PostgREST sends them (times as ISO strings).
    const procedures = await db.query<{ proretset: boolean; names: string[] | null; types: string[] }>(
      `select p.proretset, p.proargnames as names, p.proargtypes::regtype[]::text[] as types
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1 limit 1`,
      [functionName],
    );
    const procedure = procedures.rows[0];
    const sql = procedure?.proretset ? `select coalesce(jsonb_agg(t), '[]'::jsonb) as result from ${call} t` : `select ${call} as result`;
    // As PostgREST does: JSON for json/jsonb arguments, Postgres arrays for array arguments.
    const typeOf = (key: string) => procedure?.types[procedure.names?.indexOf(key) ?? -1] ?? '';
    const params = keys.map((key) => {
      const value = parameters[key];
      if (Array.isArray(value) && typeOf(key).endsWith('[]')) return value;
      return value !== null && typeof value === 'object' ? JSON.stringify(value) : value;
    });
    try {
      const rows = await queryAs<{ result: unknown }>(db, role, sql, params, claims);
      return { data: rows[0]?.result ?? null, error: null };
    } catch (error) {
      return { data: null, error: toError(error) };
    }
  };

  const storage = {
    from: (bucket: string) => ({
      async createSignedUploadUrl(path: string) {
        if (role !== 'service_role') return { data: null, error: { message: 'new row violates row-level security policy', statusCode: '403' } };
        const token = `token-${path}`;
        return { data: { path, token, signedUrl: `https://storage.test/object/upload/sign/${bucket}/${path}?token=${token}` }, error: null };
      },
      async info(path: string) {
        const storedObject = objects.get(path);
        if (!storedObject) return { data: null, error: { message: 'Object not found', statusCode: '404' } };
        return { data: { name: path, bucketId: bucket, contentType: storedObject.contentType, size: storedObject.size }, error: null };
      },
      async remove(paths: string[]) {
        for (const path of paths) objects.delete(path);
        return { data: paths.map((name) => ({ name })), error: null };
      },
    }),
  };

  return { from, rpc, storage } as unknown as SupabaseClient;
}

/**
 * Supabase's auth admin API over the test database's auth.users, as far as
 * Cera uses it. app_metadata merges on update and a null value drops a key,
 * as in GoTrue.
 */
export function fakeAuthAdmin(db: PGlite) {
  type Row = { id: string; email: string | null; raw_app_meta_data: Record<string, unknown> };
  const toUser = (row: Row) => ({ id: row.id, email: row.email ?? undefined, app_metadata: row.raw_app_meta_data, created_at: '2026-11-01T00:00:00Z' });
  const passwords = new Map<string, string>();
  const admin = {
    async listUsers({ page = 1, perPage = 50 }: { page?: number; perPage?: number } = {}) {
      const { rows } = await db.query<Row>('select id, email, raw_app_meta_data from auth.users order by email, id limit $1 offset $2', [perPage, (page - 1) * perPage]);
      return { data: { users: rows.map(toUser) }, error: null };
    },
    async getUserById(id: string) {
      const { rows } = await db.query<Row>('select id, email, raw_app_meta_data from auth.users where id::text = $1', [id]);
      return rows[0] ? { data: { user: toUser(rows[0]) }, error: null } : { data: { user: null }, error: { message: 'User not found', code: 'user_not_found' } };
    },
    async createUser(attributes: { email: string; password: string; email_confirm: boolean; app_metadata?: Record<string, unknown> }) {
      const taken = await db.query('select 1 from auth.users where lower(email) = lower($1)', [attributes.email]);
      if (taken.rows.length) return { data: { user: null }, error: { message: 'A user with this email address has already been registered', code: 'email_exists' } };
      const row: Row = { id: crypto.randomUUID(), email: attributes.email, raw_app_meta_data: { provider: 'email', ...attributes.app_metadata } };
      await db.query('insert into auth.users (id, email, raw_app_meta_data) values ($1, $2, $3)', [row.id, row.email, row.raw_app_meta_data]);
      passwords.set(row.id, attributes.password);
      return { data: { user: toUser(row) }, error: null };
    },
    async updateUserById(id: string, attributes: { app_metadata?: Record<string, unknown> }) {
      const found = await admin.getUserById(id);
      if (!found.data.user) return found;
      const metadata = Object.fromEntries(Object.entries({ ...found.data.user.app_metadata, ...attributes.app_metadata }).filter(([, value]) => value !== null));
      await db.query('update auth.users set raw_app_meta_data = $2 where id = $1', [id, metadata]);
      return admin.getUserById(id);
    },
  };
  return { admin, passwords };
}

/** The secret-key client with the auth admin API (what people management takes), and the passwords it set. */
export function fakeServer(db: PGlite): SupabaseClient & { passwords: Map<string, string> } {
  const { admin, passwords } = fakeAuthAdmin(db);
  return Object.assign(fakeSupabase(db, 'service_role'), { auth: { admin }, passwords }) as unknown as SupabaseClient & { passwords: Map<string, string> };
}

/** An object in the fake cera-media bucket. */
export interface FakeObject {
  contentType: string;
  size: number;
}

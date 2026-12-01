/**
 * What `createCera` reads from the environment when a site doesn't pass its
 * own: the Supabase project's address and keys (see the site's .env.example).
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/** An environment variable that must be set, read when it's needed (not at build time). */
export function requiredEnv(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`Missing environment variable ${name}. See .env.example.`);
  return value;
}

const options = { auth: { persistSession: false, autoRefreshToken: false } };

/** Anonymous client (NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY): can only read published pages (row-level security). */
export function publicClientFromEnv(): SupabaseClient {
  return createClient(requiredEnv('NEXT_PUBLIC_SUPABASE_URL'), requiredEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'), options);
}

/**
 * Secret-key client (SUPABASE_SECRET_KEY): bypasses row-level security.
 * Server only. Used for draft-mode preview (behind Next's draft-mode cookie)
 * and the admin's writes.
 */
export function serviceClientFromEnv(): SupabaseClient {
  return createClient(requiredEnv('NEXT_PUBLIC_SUPABASE_URL'), requiredEnv('SUPABASE_SECRET_KEY'), options);
}

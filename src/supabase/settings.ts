/**
 * A site's settings (defineSettings) in the database: one row of
 * cera_settings per site, under the key `site`. Approval settings are another
 * row there (./approvals.ts).
 *
 * Reading takes a staff client (row-level security) or the service-role one:
 * visitors can't read them, because settings can hold what a site doesn't
 * show. Saving takes the service-role client, on the server only, with a
 * `userId` from a verified session; the database checks that user's role.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { PageIssue } from '../document.ts';
import { prepareSettings, readSettings, type AnySettings, type SettingsOf, type StoredSettings } from '../settings.ts';
import { fail } from './errors.ts';
import { siteIdOrDefault } from './users.ts';

/** The site's settings as stored, for editing, and the version to save over (0 when never saved). */
export async function getStoredSettings(client: SupabaseClient, options: { site?: string } = {}): Promise<{ values: StoredSettings; version: number }> {
  const site = await siteIdOrDefault(client, options.site);
  const { data, error } = await client.from('cera_settings').select('value, version').eq('site_id', site).eq('key', 'site').maybeSingle();
  if (error) fail(error);
  const row = data as { value: StoredSettings; version: number } | null;
  return row ? { values: row.value, version: row.version } : { values: {}, version: 0 };
}

/** The site's settings as the site uses them: typed, with defaults filled in, also when never saved. */
export async function getSettings<Definition extends AnySettings>(client: SupabaseClient, definition: Definition, options: { site?: string } = {}): Promise<SettingsOf<Definition>> {
  return readSettings(definition, (await getStoredSettings(client, options)).values);
}

export type SaveSettingsResult =
  | { ok: true; values: StoredSettings; version: number; issues: PageIssue[] }
  | { ok: false; reason: 'invalid' | 'conflict' | 'forbidden'; message: string; issues: PageIssue[] };

/** Checks and saves the site's settings, which changes the site at once. `expectedVersion` is getStoredSettings' `version`. */
export async function saveSettings(
  service: SupabaseClient,
  definition: AnySettings,
  values: unknown,
  options: { expectedVersion: number; userId: string; site?: string },
): Promise<SaveSettingsResult> {
  const prepared = await prepareSettings(definition, values);
  if (!prepared.ok) return { ok: false, reason: 'invalid', message: 'Not saved. Fix the errors below.', issues: prepared.issues };
  const { data, error } = await service.rpc('cera_save_settings', {
    p_key: 'site',
    p_value: prepared.values,
    p_expected_version: options.expectedVersion,
    p_user: options.userId,
    p_site: options.site ?? null,
  });
  if (error) {
    if (error.code === 'CE409') return { ok: false, reason: 'conflict', message: 'Not saved. Someone else changed the settings after you opened them. Reload to see theirs.', issues: [] };
    if (error.code === '42501') return { ok: false, reason: 'forbidden', message: 'Your role can’t change the settings.', issues: [] };
    fail(error);
  }
  return { ok: true, values: prepared.values, version: (data as { version: number }).version, issues: prepared.issues };
}

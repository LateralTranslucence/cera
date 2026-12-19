/**
 * Managing the network, for network admins: a site's row, name, path prefix
 * and domains, and who the network admins are. All of these need the
 * secret-key client, so call them only from the server, with the acting
 * user's id from a verified session; the database checks that they are a
 * network admin (the cera_network migration).
 *
 * A site itself is defined in code (defineSite). `addSite` adds the row a
 * newly defined one needs.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { fail } from './errors.ts';
import { MEDIA_BUCKET } from './media.ts';
import { everyAccount, isNetworkAdmin } from './users.ts';

export type NetworkResult<Extra = object> = ({ ok: true } & Extra) | { ok: false; message: string };

/** An admin of every site. */
export interface NetworkAdmin {
  id: string;
  email: string;
}

const NOT_ALLOWED = 'Only network admins can change sites.';

/** What a refusal from the database says to the person, or null when it's not one of these. */
function refusal(error: { code?: string; message: string }, taken: string, invalid: string): string | null {
  if (error.code === '42501') return NOT_ALLOWED;
  if (error.code === 'CE404') return 'That site no longer exists.';
  if (error.code === 'CE409' || error.code === '23505') return taken;
  if (error.code === 'CE400' || error.code === '23514') return invalid;
  return null;
}

/** Adds the database row for a site defined in code. */
export async function addSite(service: SupabaseClient, input: { key: string; name?: string }, options: { actingUserId: string }): Promise<NetworkResult<{ id: string }>> {
  const { data, error } = await service.rpc('cera_add_site', { p_key: String(input?.key ?? ''), p_name: String(input?.name ?? ''), p_acting: options.actingUserId });
  if (error) {
    const message = refusal(error, 'That key is a site already, or another site’s path prefix.', 'A site’s key is lowercase letters, digits and hyphens.');
    if (message) return { ok: false, message };
    fail(error);
  }
  return { ok: true, id: String(data) };
}

/** Sets a site's name and path prefix ('' or null: reached by its domains only). */
export async function saveSite(
  service: SupabaseClient,
  input: { siteId: string; name: string; pathPrefix?: string | null },
  options: { actingUserId: string },
): Promise<NetworkResult> {
  const name = String(input?.name ?? '').trim();
  if (!name) return { ok: false, message: 'Give the site a name.' };
  const prefix = String(input?.pathPrefix ?? '').trim().replace(/^\/+|\/+$/g, '').toLowerCase();
  const { error } = await service.rpc('cera_save_site', { p_site: input.siteId, p_name: name, p_path_prefix: prefix || null, p_acting: options.actingUserId });
  if (error) {
    const message = refusal(
      error,
      `Another site already uses “${prefix}”, as its prefix or its key.`,
      prefix ? `“${prefix}” can’t be a path prefix. Use lowercase letters, digits and hyphens; not admin, api or sites. The default site has none.` : 'Give the site a name.',
    );
    if (message) return { ok: false, message };
    fail(error);
  }
  return { ok: true };
}

/** A domain as someone might paste it (https://Shop.Example.com/) as a host: shop.example.com. */
export function cleanDomain(value: string): string {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//, '')
    .replace(/\/.*$/, '')
    .replace(/\.$/, '');
}

/** Replaces a site's domains. `primary` is the one its links and emails use: the first, when none is named. */
export async function setSiteDomains(
  service: SupabaseClient,
  input: { siteId: string; domains: string[]; primary?: string | null },
  options: { actingUserId: string },
): Promise<NetworkResult> {
  const domains = [...new Set((Array.isArray(input?.domains) ? input.domains : []).map(cleanDomain).filter(Boolean))];
  const primary = input?.primary ? cleanDomain(input.primary) : null;
  const { error } = await service.rpc('cera_set_site_domains', { p_site: input.siteId, p_domains: domains, p_primary: primary && domains.includes(primary) ? primary : null, p_acting: options.actingUserId });
  if (error) {
    const message = refusal(error, 'One of those domains belongs to another site.', 'Enter domains like example.com or shop.example.com, without a port or a path.');
    if (message) return { ok: false, message };
    fail(error);
  }
  return { ok: true };
}

/**
 * Deletes a site with everything it holds: its pages and their history,
 * form submissions, media library, settings, domains and memberships.
 * Accounts stay. `confirmKey` is what the person typed to confirm, and has
 * to be the site's key; the default site can't be deleted.
 *
 * The database rows go in one transaction; the files are removed from
 * Storage afterwards. `filesLeft` counts the ones Storage wouldn't remove:
 * nothing points at them any more, and they can be deleted in the bucket.
 * The site's definition in code stays until it's taken out and deployed.
 */
export async function deleteSite(
  service: SupabaseClient,
  input: { siteId: string; confirmKey: string },
  options: { actingUserId: string },
): Promise<NetworkResult<{ files: number; filesLeft: number }>> {
  const { data, error } = await service.rpc('cera_delete_site', { p_site: input?.siteId, p_key: String(input?.confirmKey ?? '').trim(), p_acting: options.actingUserId });
  if (error) {
    const message = refusal(error, 'That site can’t be deleted.', 'Type the site’s key to confirm. The default site can’t be deleted.');
    if (message) return { ok: false, message };
    fail(error);
  }
  const paths = (data as string[] | null) ?? [];
  let filesLeft = 0;
  for (let i = 0; i < paths.length; i += 100) {
    const batch = paths.slice(i, i + 100);
    const result = await service.storage.from(MEDIA_BUCKET).remove(batch);
    if (result.error) filesLeft += batch.length;
  }
  return { ok: true, files: paths.length, filesLeft };
}

/** The accounts that are admins of every site, by email. */
export async function listNetworkAdmins(service: SupabaseClient): Promise<NetworkAdmin[]> {
  return (await everyAccount(service))
    .filter(isNetworkAdmin)
    .map((user) => ({ id: user.id, email: user.email ?? '' }))
    .sort((first, second) => first.email.localeCompare(second.email));
}

/**
 * Makes an existing account a network admin (by its email), or stops one
 * being it (by its id). A network admin can't remove themself, so there is
 * always one left.
 */
export async function setNetworkAdmin(
  service: SupabaseClient,
  input: { email?: string; userId?: string; admin: boolean },
  options: { actingUserId: string },
): Promise<NetworkResult<{ admin: NetworkAdmin }>> {
  const acting = await service.rpc('cera_is_network_admin', { p_user: options.actingUserId });
  if (acting.error) fail(acting.error);
  if (acting.data !== true) return { ok: false, message: NOT_ALLOWED };

  const email = String(input?.email ?? '').trim().toLowerCase();
  const accounts = await everyAccount(service);
  const account = input?.userId ? accounts.find((user) => user.id === input.userId) : accounts.find((user) => email && (user.email ?? '').toLowerCase() === email);
  if (!account) return { ok: false, message: input?.userId ? 'That account no longer exists.' : 'No account has that email. Add the person to a site first (People), then make them a network admin.' };
  if (!input.admin && account.id === options.actingUserId) return { ok: false, message: 'You can’t remove yourself. Ask another network admin.' };
  if (input.admin && isNetworkAdmin(account)) return { ok: false, message: 'That account is a network admin already.' };

  // app_metadata merges; null drops the key.
  const { error } = await service.auth.admin.updateUserById(account.id, { app_metadata: { cera_network_admin: input.admin ? true : null } });
  if (error) fail(error);
  return { ok: true, admin: { id: account.id, email: account.email ?? '' } };
}

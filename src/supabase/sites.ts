/**
 * The install's sites and their domains, as the database has them. Visitors
 * can't read these tables, so pass the secret-key client (server only).
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { SiteInfo } from '../sites.ts';
import { fail } from './errors.ts';

/** Every site, the default one first, then by key. */
export async function listSites(service: SupabaseClient): Promise<SiteInfo[]> {
  const [sites, domains] = await Promise.all([
    service.from('cera_sites').select('id, key, name, path_prefix, is_default'),
    service.from('cera_site_domains').select('domain, site_id, is_primary'),
  ]);
  if (sites.error) fail(sites.error);
  if (domains.error) fail(domains.error);
  const hosts = (domains.data ?? []) as Array<{ domain: string; site_id: string; is_primary: boolean }>;
  return ((sites.data ?? []) as Array<{ id: string; key: string; name: string; path_prefix: string | null; is_default: boolean }>)
    .map((site) => {
      const own = hosts.filter((host) => host.site_id === site.id);
      const primary = own.find((host) => host.is_primary)?.domain;
      return {
        id: site.id,
        key: site.key,
        name: site.name,
        pathPrefix: site.path_prefix,
        isDefault: site.is_default,
        domains: own.map((host) => host.domain).sort(),
        ...(primary && { primaryDomain: primary }),
      };
    })
    .sort((first, second) => Number(second.isDefault) - Number(first.isDefault) || first.key.localeCompare(second.key));
}

/**
 * The admin of an install with several sites, above any one site: where
 * `/admin` sends each person, and the Network screen (`/admin/network`),
 * where network admins set each site's name and addresses and say who the
 * network admins are.
 *
 * createCera (cera.tsx) sets this up; it isn't used on its own.
 */
import type { ComponentType, ReactNode } from 'react';
import { redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AdminScreenProps } from '../admin/AdminClient.tsx';
import type { NetworkSite } from '../admin/NetworkManager.tsx';
import type { CeraRole } from '../roles.ts';
import { hostName, type SiteInfo } from '../sites.ts';
import { addSite, deleteSite, isNetworkAdmin, listNetworkAdmins, listSites, saveSite, setNetworkAdmin, setSiteDomains, type NetworkResult } from '../supabase/index.ts';
import type { ShellProps } from './admin-screens.tsx';
import type { Staff } from './auth.ts';
import { sitesChanged } from './cache.ts';

export interface NetworkAdminOptions {
  /** The keys of the sites defined in code, the main one (whose frame the Network screen uses) first. */
  keys: readonly string[];
  /** The main site's: who is signed in, and the admin's frame. */
  requireStaff: (minimum?: CeraRole) => Promise<Staff>;
  userClient: () => Promise<SupabaseClient>;
  Shell: ComponentType<ShellProps>;
  Client: ComponentType<AdminScreenProps>;
  serviceClient: () => SupabaseClient;
  /** The sites as the database has them (cached). */
  siteList: () => Promise<SiteInfo[]>;
  /** The host the admin is open at, or undefined outside a request. */
  host: () => Promise<string | undefined>;
  /** The admin's address, e.g. `/admin`. */
  adminRoot: string;
  apiPath: string;
  /** Called after sites or domains change. Default: sitesChanged(). */
  changed?: () => void;
}

/** The ids a `returns setof uuid` function sent, however the client shaped them. */
export function idsOf(data: unknown): string[] {
  return (Array.isArray(data) ? data : []).map((row: unknown) => (typeof row === 'string' ? row : String(Object.values((row ?? {}) as object)[0] ?? '')));
}

export function createNetworkAdmin(options: NetworkAdminOptions) {
  const { keys, adminRoot, serviceClient, Client, Shell } = options;
  const changed = options.changed ?? sitesChanged;

  /** The signed-in network admin. Anyone else is sent back to the admin's home. */
  async function requireNetworkAdmin(): Promise<Staff> {
    // A network admin is an admin of every site, the main one included; getUser read the account fresh.
    const staff = await options.requireStaff('admin');
    if (!isNetworkAdmin(staff.user)) redirect(`${adminRoot}?error=forbidden`);
    return staff;
  }

  /**
   * `/admin`: on a site's own domain, that site; on any other address, or
   * when they have no role there, the first site this person has a role on
   * (the default site first). Signed out: signing in, which comes back here. `query` is kept, so a refusal still shows.
   */
  async function Home({ query }: { query: Record<string, string | undefined> }): Promise<never> {
    const client = await options.userClient();
    const { data } = await client.auth.getUser();
    if (!data.user) redirect(`${adminRoot}/login`);
    const sites = (await options.siteList()).filter((site) => keys.includes(site.key));
    let mine = sites;
    if (!isNetworkAdmin(data.user)) {
      const found = await client.rpc('cera_my_sites');
      const ids = new Set(idsOf(found.data));
      mine = sites.filter((site) => ids.has(site.id));
    }
    if (mine.length === 0) redirect(`${adminRoot}/login?error=no-role`);
    const host = hostName(await options.host());
    const opened = mine.find((site) => site.domains.includes(host)) ?? mine[0]!;
    // "No role" was about another site; this one they have.
    const kept = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined && entry[1] !== 'no-role')).toString();
    redirect(`${adminRoot}/${opened.key}${kept ? `?${kept}` : ''}`);
  }

  /** The Network screen: every site (in the database, in code, or both) and the network admins. */
  async function Screen(): Promise<ReactNode> {
    const staff = await requireNetworkAdmin();
    const service = serviceClient();
    // Read fresh, not from the minute-long cache: this is where they're changed.
    const [stored, admins] = await Promise.all([listSites(service), listNetworkAdmins(service)]);
    const sites: NetworkSite[] = [
      ...stored.map((site) => ({
        id: site.id,
        key: site.key,
        name: site.name,
        pathPrefix: site.pathPrefix,
        isDefault: site.isDefault,
        domains: [...(site.primaryDomain ? [site.primaryDomain] : []), ...site.domains.filter((domain) => domain !== site.primaryDomain)],
        inCode: keys.includes(site.key),
        ...(keys.includes(site.key) && { adminHref: `${adminRoot}/${site.key}` }),
      })),
      ...keys.filter((key) => !stored.some((site) => site.key === key)).map((key) => ({ key, name: key, pathPrefix: null, isDefault: false, domains: [], inCode: true })),
    ];
    return (
      <Shell staff={staff} active="network">
        <div className="cera-screen">
          <div className="cera-screen__head">
            <div>
              <p className="cera-breadcrumb">Every site</p>
              <h1 className="cera-screen__title">Network</h1>
            </div>
          </div>
          <Client screen="network" sites={sites} admins={admins} currentUserId={staff.user.id} basePath={adminRoot} apiPath={options.apiPath} site="network" />
        </div>
      </Shell>
    );
  }

  /** The Network screen's actions, run as `network:<name>`. Each checks the network admin itself; the database checks again. */
  const actions = {
    /** Adds the database row for a site defined in code. */
    async addSite(input: { key: string }): Promise<NetworkResult> {
      const staff = await requireNetworkAdmin();
      const key = String(input?.key ?? '');
      if (!keys.includes(key)) return { ok: false, message: `No site in code has the key “${key}”. Define it (defineSite) and deploy first.` };
      const result = await addSite(serviceClient(), { key }, { actingUserId: staff.user.id });
      if (result.ok) changed();
      return result.ok ? { ok: true } : result;
    },

    /** Saves a site's name, path prefix and domains (the first is the primary one). */
    async saveSite(input: { siteId: string; name: string; pathPrefix?: string; domains?: string[] }): Promise<NetworkResult> {
      const staff = await requireNetworkAdmin();
      const service = serviceClient();
      const saved = await saveSite(service, { siteId: String(input?.siteId ?? ''), name: input?.name, pathPrefix: input?.pathPrefix }, { actingUserId: staff.user.id });
      if (!saved.ok) return saved;
      const domains = Array.isArray(input?.domains) ? input.domains.map(String) : [];
      const hosts = await setSiteDomains(service, { siteId: input.siteId, domains, primary: domains[0] }, { actingUserId: staff.user.id });
      changed();
      // The name and prefix are saved either way.
      return hosts.ok ? hosts : { ok: false, message: `The name and prefix were saved, but not the domains. ${hosts.message}` };
    },

    /**
     * Deletes a site and everything it holds (its pages, media, submissions, settings, domains and roles).
     * `confirmKey` is the site's key as the person typed it. The default site can't be deleted.
     */
    async deleteSite(input: { siteId: string; confirmKey: string }): Promise<NetworkResult<{ files: number; filesLeft: number }>> {
      const staff = await requireNetworkAdmin();
      const result = await deleteSite(serviceClient(), { siteId: String(input?.siteId ?? ''), confirmKey: String(input?.confirmKey ?? '') }, { actingUserId: staff.user.id });
      if (result.ok) changed();
      return result;
    },

    /** Makes an account a network admin (by email), or stops one being it (by id). */
    async setAdmin(input: { email?: string; userId?: string; admin: boolean }): Promise<NetworkResult> {
      const staff = await requireNetworkAdmin();
      const result = await setNetworkAdmin(serviceClient(), { email: input?.email, userId: input?.userId, admin: input?.admin === true }, { actingUserId: staff.user.id });
      return result.ok ? { ok: true } : result;
    },
  };

  return { Home, Screen, actions, requireNetworkAdmin };
}

export type NetworkAdmin = ReturnType<typeof createNetworkAdmin>;

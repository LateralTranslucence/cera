/**
 * The whole admin, the public site's pages and menus, and Cera's route
 * handlers, from one call. A site keeps a few short files in `app/` and its
 * settings in `cera/`; its pages come from createSite (./site.ts), the same
 * public side without the admin:
 *
 *   // cera/server.tsx: the admin and Cera's handlers
 *   import 'server-only';
 *   export const cera = createCera({ contentTypes, views, Client: CeraAdminClient, mail: smtpMail() });
 *
 *   // cera/public.tsx (or the site's site.tsx): the site's pages, with no admin
 *   import 'server-only';
 *   import { createSite } from '@lateraltranslucence/cera/next/site';
 *   export const site = createSite({ contentTypes, views });
 *
 *   // cera/actions.ts: the admin's one server action
 *   'use server';
 *   export async function ceraAction(name, ...args) { return cera.runAction(name, args); }
 *
 *   // app/(site)/[[...path]]/page.tsx: every page of the site
 *   export default site.SitePage;
 *   export const generateMetadata = site.siteMetadata;
 *   export const generateStaticParams = site.staticParams;
 *
 *   // app/admin/[[...path]]/page.tsx: every admin screen
 *   export default cera.Page;
 *   export const generateMetadata = cera.generateMetadata;
 *
 *   // app/api/cera/[...path]/route.ts: forms, search, preview, cleanup, the CSV export, signing out
 *   export const { GET, POST } = cera.routes;
 *
 * The site's layout shows menus with `site.loadMenu('main')` (and NavMenu)
 * and the preview banner with `<site.PreviewBanner />`.
 *
 * The site's layout, page and views import `site`, never `cera`'s module,
 * and take Cera's parts (NavMenu, Panels, defineSite…) from cera/next/site,
 * not cera/next: Next sends the browser every client component a route's
 * server modules import or re-export, drawn or not, and `cera` brings the
 * admin's screens and is given the admin's `Client` (AdminClient, with the
 * page editor: over half a megabyte). A dynamic `import()` of it doesn't
 * help; Next counts those too. createCera builds its public side as
 * createSite does (./public-site.tsx), so the two read the same rows under
 * the same cache keys and tags, and publishing in the admin drops what
 * `site` kept. Give `site` the options of `cera`'s that change what a page
 * shows or where it posts (`views`, `icons`, `publicClient`, `apiPath`).
 *
 * Published pages are rendered on their first visit and kept, until
 * something is published (./cache.ts); draft-mode preview renders per
 * request. Nothing on the way reads the request's headers or cookies outside
 * preview, so a route file must not say `dynamic = 'force-dynamic'`.
 *
 * The Supabase clients and who is signed in come from the environment
 * (NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
 * SUPABASE_SECRET_KEY) unless the site passes its own. Screens, handlers and
 * page loading live in the package, so updating Cera updates them. A site
 * adds screens of its own with `screens` and sidebar entries with `items`.
 *
 * Several sites in one install: each is defined with its own content types
 * and views, and gets a folder of its own in `app/` (so its own layout and
 * CSS). The proxy (./proxy) sends each request to its site's folder, by the
 * request's domain or path prefix (../sites.ts):
 *
 *   // sites/shop/site.tsx: the shop, and its pages (createSite, by its key)
 *   export const shopSite = defineSite({ key: 'shop', contentTypes: shopTypes });
 *   export const shop = createSite(shopSite);
 *
 *   // cera/server.tsx: every site, each with its admin's browser side
 *   export const cera = createCera({
 *     sites: [defaultSite, { ...shopSite, Client: ShopAdminClient }],
 *     Client: CeraAdminClient,
 *   });
 *
 *   // app/sites/shop/[base]/[[...path]]/page.tsx
 *   import { shop } from '@/sites/shop/site.tsx';
 *   export default shop.SitePage;
 *   export const generateMetadata = shop.siteMetadata;
 *   export const generateStaticParams = shop.staticParams;
 *
 *   // app/sites/shop/[base]/layout.tsx: shop.loadMenu('main', params), <shop.PreviewBanner />, links with shop.href('/', params)
 *
 * Each site's pages import their own handle, never cera/server.tsx's
 * `cera.site('shop')`: that module lists every site's `Client` and every
 * site's views, so the shop's visitors would get all of them (above). A
 * site's handle depends only on the database's site list and the data
 * cache, not on the other sites, so createSite serves its pages as the
 * full Cera would. Make it the way cera/server.tsx's Cera is made: with the
 * site's key once that lists `sites` (pages are then cached under the
 * key), without while there is one. Made the other way, the two would keep
 * pages apart, and publishing wouldn't drop the site's. And a site's
 * `Client` is added where cera/server.tsx lists it, not in its defineSite:
 * the site's pages import that file.
 *
 * `[base]` is what the shop's links start with where it was asked for: the
 * proxy puts it in the address (`_` on the shop's own domain, `shop` under
 * its prefix), so its pages are kept apart for each and needn't read the
 * host.
 *
 * The default site stays where one site's pages are (app/(site)/…), with
 * its own handle made the same way (`createSite(defaultSite)`). Each key is
 * a site in the database (cera_sites).
 *
 * The admin stays one set of files (app/admin/[[...path]]/page.tsx and the
 * one server action). Each site's screens are under its key
 * (/admin/shop/…), people sign in at /admin/login and land on the site
 * whose domain they're on (or the first they have a role on), the sidebar switches between their sites, and
 * network admins get /admin/network for sites' names, addresses and the
 * network admins. A site whose content types differ from the others' needs
 * its own browser wrapper (its `Client`, given in cera/server.tsx).
 */
import type { ComponentType, ReactNode } from 'react';
import { draftMode, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { adminPathOf, adminTitleOf, rootTypeOf, type AnyContentType } from '../content-type.ts';
import { approvalEmail, type ApprovalNotice } from '../approvals.ts';
import { CERA_ROLES, roleAtLeast } from '../roles.ts';
import { siteAddress, type SiteInfo } from '../sites.ts';
import { formType } from '../forms/form-type.ts';
import { iconType } from '../icons/icon-type.ts';
import type { AdminScreenProps } from '../admin/AdminClient.tsx';
import { adminPage } from '../pages/admin-page.ts';
import type { AnySettings } from '../settings.ts';
import { getApprovalSettings, getStoredSettings, isNetworkAdmin, listCeraUsers, listPages, listSubmissions } from '../supabase/index.ts';
import { createAdminActions, type AdminActions, type AdminActionsOptions } from './admin-actions.ts';
import { createAdminScreens, type AdminItem, type ShellProps } from './admin-screens.tsx';
import { createStaffAuth, type StaffAuth, type Staff } from './auth.ts';
import { cacheLive, cachedSites, pagesChanged } from './cache.ts';
import { createCleanupHandler } from './cleanup.ts';
import { publicClientFromEnv, requiredEnv, serviceClientFromEnv } from './env.ts';
import { createFormHandler, type FormHandlerOptions } from './forms.ts';
import { createNetworkAdmin, idsOf } from './network.tsx';
import { createExitPreviewHandler, createPreviewHandler, previewSecret } from './preview.ts';
import { NOT_A_SITE, requestHost, SITE_KEY, siteIcons, sitePages, sitePlace, type RouteParams, type SiteIcons, type SiteNetwork } from './public-site.tsx';
import { createSearchHandler } from './search.ts';
import { createSubmissionsExportHandler } from './submissions.ts';
import { TeamScreen, teamItems } from './team.tsx';
import type { Views } from './views.ts';

export type { SiteParams } from './public-site.tsx';

/** One email Cera sends: what createCera's `mail` gets (cera/smtp's smtpMail makes one). */
export interface CeraEmail {
  to: string[];
  replyTo?: string;
  subject: string;
  text: string;
  html: string;
}

/** A screen of the site's own, at `<basePath>/<key>/…`, inside the admin's frame. */
export interface CeraScreen {
  /** Its title, for the browser tab. */
  title: string | ((path: string[]) => string);
  /** Draws it. `path` is what follows the key (e.g. ['about'] for /admin/team/about). Wrap the content in `Shell`. */
  render: (props: { staff: Staff; path: string[]; searchParams: Record<string, string | undefined>; Shell: ComponentType<ShellProps> }) => ReactNode | Promise<ReactNode>;
  /** The role it needs. Default: anyone with access. */
  role?: Staff['role'];
}

export interface CeraOptions<Types extends readonly AnyContentType[] = readonly AnyContentType[]> {
  contentTypes: Types;
  /**
   * Which component shows each routed type's pages on the site (`SitePage`),
   * by type name. Cera's landing and simple pages (cera/pages), and types
   * extended from them, have views already; naming one here replaces it.
   */
  views?: Views<Types>;
  /** The site's own settings (defineSettings): what the admin's Settings screen edits and `loadSettings` reads. Give the same definition to AdminClient (`siteSettings`). */
  settings?: AnySettings;
  /** Who is signed in (createStaffAuth's result). Default: createStaffAuth from NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY. */
  auth?: Pick<StaffAuth, 'requireStaff' | 'userClient'>;
  /** Reads live pages: the anonymous (publishable key) client. Default: from the environment. */
  publicClient?: () => SupabaseClient;
  /** The secret-key client, for writes. Server only. Default: from the environment (SUPABASE_SECRET_KEY). */
  serviceClient?: () => SupabaseClient;
  /** The site's browser wrapper around AdminClient (it adds the content types and the server action). */
  Client: ComponentType<AdminScreenProps>;
  /**
   * The site's icon sets, in the picker's order; `draft` includes the site's
   * own icons' working copies, and `site` is the site's id in an install with
   * several. Default: the Icon type's icons (when the site has it), then
   * Lucide. `false` for none.
   */
  icons?: SiteIcons | false;
  /**
   * Sends Cera's emails: form alerts and confirmations, and approval notices
   * (cera/smtp's smtpMail() sends them by SMTP). Without it, form emails are
   * logged and skipped, and approvals send none.
   */
  mail?: (emails: CeraEmail[]) => Promise<void>;
  /** The site's public address, for links in emails. Default: CERA_SITE_URL, else the Vercel production domain, else the request's own. */
  siteUrl?: () => string | undefined | Promise<string | undefined>;
  /** Sends form emails, instead of `mail` (createFormHandler's `sendEmails`). */
  sendEmails?: FormHandlerOptions['sendEmails'];
  /** Tells people about approvals, instead of `mail` (createAdminActions' `approvalChanged`). */
  approvalChanged?: AdminActionsOptions['approvalChanged'];
  /** Called after the live site changes. Default: pagesChanged(). */
  liveChanged?: () => void;
  /** Secrets, read per request. Defaults: CERA_PREVIEW_SECRET, CRON_SECRET and SUPABASE_SECRET_KEY. */
  secrets?: { preview?: () => string | undefined; cron?: () => string | undefined; forms?: () => string | undefined };
  /** Screens of the site's own, by the first part of their address. */
  screens?: Record<string, CeraScreen>;
  /** Sidebar entries for them, for this person (leave out what their role can't open). */
  items?: (staff: Staff) => AdminItem[] | Promise<AdminItem[]>;
  /** The order of the sidebar's groups. Default: Content, Library, Site. */
  sections?: readonly string[];
  /** The admin's address. Default `/admin`. */
  basePath?: string;
  /** Where `routes` is mounted. Default `/api/cera`. */
  apiPath?: string;
}

/** One of several sites: its key in the database (cera_sites), and what's its own. Make one with defineSite. */
export interface CeraSite<Types extends readonly AnyContentType[] = readonly AnyContentType[]> extends Pick<CeraOptions<Types>, 'contentTypes' | 'views' | 'settings' | 'icons' | 'screens' | 'items' | 'sections'> {
  /** The site's key: lowercase letters, digits and hyphens. The default site's is `default`. Its admin is at `<basePath>/<key>`. */
  key: string;
  /**
   * This site's browser wrapper around AdminClient, with this site's content
   * types (the browser needs them, and they can't be passed from the
   * server). Default: createCera's `Client`, which fits when every site has
   * the same content types. Add it where the admin's createCera lists the
   * site (`{ ...shopSite, Client: ShopAdminClient }`), not in the site's own
   * defineSite: the site's pages import that, and Next would send its
   * visitors the admin.
   */
  Client?: ComponentType<AdminScreenProps>;
}

/** createCera for several sites: what they share, and each site's own (defineSite). */
export interface CeraNetworkOptions extends Omit<CeraOptions, 'contentTypes' | 'views' | 'settings' | 'icons' | 'screens' | 'items' | 'sections' | 'auth' | 'Client'> {
  /** The browser wrapper for sites that name none of their own (defineSite's `Client`). */
  Client?: ComponentType<AdminScreenProps>;
  /**
   * Who is signed in, for one site: its `requireStaff` must check the
   * person's role on that site (createStaffAuth's `site` takes `id`).
   * Default: createStaffAuth from the environment, per site.
   */
  auth?: (site: { key: string; id: () => Promise<string> }) => Pick<StaffAuth, 'requireStaff' | 'userClient'>;
  // Each site has its own content types, so each is checked where it's defined (defineSite).
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  sites: readonly CeraSite<any>[];
  /** The sites as the database has them. Default: read with the secret-key client, cached for a minute. */
  siteList?: () => Promise<SiteInfo[]>;
  /** Called after the Network screen changes a site or its domains. Default: sitesChanged(), which clears that cache. */
  sitesChanged?: () => void;
}

// A site's site.tsx makes it, and the site's pages import that file, so it lives where they can import it without the admin.
export { defineSite } from './define-site.ts';

/** Which of several sites a createCera is for (createCera's own use). */
interface Network extends SiteNetwork {
  /** The keys of every site defined in code: the ones with an admin to open. */
  keys: () => string[];
}

type Params = RouteParams;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const BUILT_IN = new Set(['login', 'account', 'users', 'settings', 'approvals', 'media', 'submissions']);
const SUBMISSIONS_BATCH = 50;

/** One value per name: the first of repeated ones. */
function flat(searchParams: Record<string, string | string[] | undefined>): Record<string, string | undefined> {
  return Object.fromEntries(Object.entries(searchParams).map(([key, value]) => [key, Array.isArray(value) ? value[0] : value]));
}

function createOne<const Types extends readonly AnyContentType[]>(options: CeraOptions<Types>, network?: Network) {
  // With several sites, each one's admin is under its key: /admin/shop/…. Signing in is at the root.
  const adminRoot = options.basePath ?? '/admin';
  const basePath = network ? `${adminRoot}/${network.key}` : adminRoot;
  const apiPath = options.apiPath ?? '/api/cera';
  const { contentTypes, Client, settings: siteSettings } = options;
  // Where the site is (its row, link prefix and cache scope), as its public side (./public-site.tsx) has it.
  const place = sitePlace(network);
  const { siteInfo, baseFor, scope } = place;
  const cached = { site: scope?.key };
  /** Cera's endpoints for this site: under /sites/<key> when it's one of several. */
  const siteApi = scope ? `${apiPath}/sites/${scope.key}` : apiPath;
  /** What the browser side is told: this site's admin and endpoints, and which site its actions are for. */
  const places = { basePath, apiPath: siteApi, ...(network && { site: network.key }) };
  const publicClient = options.publicClient ?? publicClientFromEnv;
  const serviceClient = options.serviceClient ?? serviceClientFromEnv;
  // Made on first use, so a missing variable is reported then (not at build time).
  let envAuth: StaffAuth | undefined;
  const fromEnv = () =>
    (envAuth ??= createStaffAuth({
      url: requiredEnv('NEXT_PUBLIC_SUPABASE_URL'),
      publishableKey: requiredEnv('NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY'),
      signInPath: `${adminRoot}/login`,
      forbiddenPath: `${basePath}?error=forbidden`,
      // Someone with no role here may have one on another site: the admin's home finds it.
      ...(scope && { site: scope.id, noRolePath: `${adminRoot}?error=no-role` }),
    }));
  const auth: Pick<StaffAuth, 'requireStaff' | 'userClient'> = options.auth ?? {
    userClient: () => fromEnv().userClient(),
    requireStaff: (minimum) => fromEnv().requireStaff(minimum),
  };
  const requireStaff = auth.requireStaff;
  const hasForms = contentTypes.some((contentType) => contentType.name === formType.name);
  const formsType = contentTypes.find((contentType) => contentType.name === formType.name);
  const iconsType = contentTypes.find((contentType) => contentType.name === iconType.name);
  const icons = siteIcons(contentTypes, options.icons);
  // Admin pages (cera/pages' adminPage, or a type extended from it) are read under Team.
  const adminPagesType = contentTypes.find((contentType) => rootTypeOf(contentType) === adminPage);
  const ownScreens: Record<string, CeraScreen> = {
    ...(adminPagesType && {
      team: { title: 'Team', render: (props) => <TeamScreen {...props} contentType={adminPagesType} basePath={basePath} /> },
    }),
    // The site's own; one called `team` replaces Cera's.
    ...options.screens,
  };
  for (const key of Object.keys(options.screens ?? {})) {
    if (BUILT_IN.has(key) || contentTypes.some((contentType) => adminPathOf(contentType) === key)) throw new Error(`createCera: the screen "${key}" has the same address as one of Cera's (${basePath}/${key}). Pick another key.`);
  }

  /** The site's public address, for links in emails. */
  async function siteUrl(): Promise<string> {
    const own = await options.siteUrl?.();
    if (own) return own;
    if (process.env.CERA_SITE_URL) return process.env.CERA_SITE_URL;
    if (process.env.VERCEL_PROJECT_PRODUCTION_URL) return `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`;
    return (await requestOrigin()) ?? 'http://localhost:3000';
  }

  /** The address the admin is open at (`https://example.com`), or undefined outside a request. */
  async function requestOrigin(): Promise<string | undefined> {
    try {
      const request = await headers();
      const host = request.get('x-forwarded-host') ?? request.get('host');
      if (host) return `${request.get('x-forwarded-proto') ?? (host.startsWith('localhost') || host.startsWith('127.') ? 'http' : 'https')}://${host}`;
    } catch {
      // Outside a request: no address to go by.
    }
    return undefined;
  }

  const mail = options.mail;
  const sendEmails = options.sendEmails ?? mail;
  /** Approval notices by `mail`: one email per person, so recipients don't see each other's addresses. */
  const approvalChanged =
    options.approvalChanged ??
    (mail &&
      (async (notice: ApprovalNotice) => {
        const contentType = contentTypes.find((candidate) => candidate.name === notice.page.contentType);
        if (!contentType) return;
        const email = approvalEmail(notice, new URL(`${basePath}/${adminPathOf(contentType)}/${notice.page.id}`, await siteUrl()).href);
        if (!email) return;
        for (const to of email.to) await mail([{ to: [to], subject: email.subject, text: email.text, html: email.html }]);
      }));

  const actions = createAdminActions({
    contentTypes,
    ...(siteSettings && { settings: siteSettings }),
    staff: requireStaff,
    userClient: auth.userClient,
    serviceClient,
    ...(icons && { icons: (client: SupabaseClient, site?: string) => icons(client, true, site) }),
    liveChanged: options.liveChanged ?? (() => pagesChanged(scope?.key)),
    approvalChanged,
    // The default site's files stay where one site's are; every other site's go under its key.
    ...(network && network.key !== 'default' && { mediaFolder: `sites/${network.key}` }),
    paths: { afterSignIn: adminRoot, signIn: `${adminRoot}/login` },
  });

  /** The sidebar's switcher: this site, and the others this person has a role on that code defines. */
  async function switcher(staff: Staff) {
    const [all, info, host] = [await network!.sites(), await siteInfo(), await requestHost()];
    const everywhere = isNetworkAdmin(staff.user);
    let mine: Set<string> | undefined;
    if (!everywhere) {
      const { data } = await staff.client.rpc('cera_my_sites');
      mine = new Set(idsOf(data));
    }
    const keys = network!.keys();
    return {
      name: info.name || info.key,
      sites: all
        .filter((site) => keys.includes(site.key) && (!mine || mine.has(site.id)))
        .map((site) => ({ name: site.name || site.key, href: `${adminRoot}/${site.key}`, ...(site.key === network!.key && { current: true }) })),
      ...(everywhere && { networkHref: `${adminRoot}/network` }),
      viewHref: siteAddress(all, info, host),
    };
  }

  /**
   * What the full addresses of the site's pages start with, for the editor's
   * link to the live page: the same place as the sidebar's View site.
   */
  async function publicAddress(): Promise<string> {
    const origin = await requestOrigin();
    const home = network ? siteAddress(await network.sites(), await siteInfo(), await requestHost()) : '/';
    return (home.startsWith('/') ? `${origin ?? ''}${home}` : home).replace(/\/$/, '');
  }

  /** Cera's own sidebar entries, before the site's. */
  async function builtInItems(staff: Staff): Promise<AdminItem[]> {
    return [
      ...(await screens.approvalsItem(staff)),
      // Submissions are personal data: editors and admins only.
      ...(hasForms && roleAtLeast(staff.role, 'editor')
        ? [{ key: 'submissions', section: 'Content', label: 'Submissions', href: `${basePath}/submissions`, icon: 'inbox' as const, ...(formsType && { after: adminPathOf(formsType) }) }]
        : []),
      { key: 'media', section: 'Library', label: 'Media', href: `${basePath}/media`, icon: 'media' as const, ...(iconsType && { before: adminPathOf(iconsType) }) },
      ...(staff.role === 'admin'
        ? [{ key: 'people', section: 'Site', label: 'People', href: `${basePath}/users`, icon: 'people' as const }]
        : []),
      // The site's own settings, for the role they ask for; approvals are for admins.
      ...(roleAtLeast(staff.role, siteSettings?.role ?? 'admin') ? [{ key: 'settings', section: 'Site', label: 'Settings', href: `${basePath}/settings`, icon: 'sliders' as const }] : []),
      ...(adminPagesType && !options.screens?.team ? await teamItems(staff, adminPagesType, basePath) : []),
    ];
  }

  const screens = createAdminScreens({
    contentTypes,
    requireStaff,
    Editor: async (props) => <Client screen="editor" icons={Boolean(icons)} siteUrl={await publicAddress()} {...places} {...props} />,
    signOut: `${apiPath}/sign-out`,
    items: async (staff) => [...(await builtInItems(staff)), ...((await options.items?.(staff)) ?? [])],
    sections: options.sections,
    basePath,
    submissionsHref: `${basePath}/submissions?form=`,
    ...(network && { site: switcher }),
  });
  const { Shell } = screens;

  /** A screen's head: the breadcrumb and title. */
  const Head = ({ section, title, children }: { section: string; title: string; children?: ReactNode }) => (
    <div className="cera-screen__head">
      <div>
        <p className="cera-breadcrumb">{section}</p>
        <h1 className="cera-screen__title">{title}</h1>
      </div>
      {children}
    </div>
  );

  async function Account() {
    const staff = await requireStaff();
    return (
      <Shell staff={staff} active="account">
        <div className="cera-screen">
          <Head section="You" title="Account" />
          <section className="cera-section">
            <h2>Your password</h2>
            <p className="cera-note" style={{ marginBottom: 16 }}>
              Signed in as {staff.user.email}. If an admin gave you a temporary password, change it here.
            </p>
            <Client screen="password" {...places} />
          </section>
        </div>
      </Shell>
    );
  }

  async function People() {
    const staff = await requireStaff('admin');
    // With several sites, a site's admin sees its own people; accounts that are only on other sites are for network admins.
    const users = await listCeraUsers(serviceClient(), { site: staff.site, members: Boolean(network) && !isNetworkAdmin(staff.user) });
    return (
      <Shell staff={staff} active="people">
        <div className="cera-screen">
          <Head section="Site" title="People" />
          <p className="cera-note">
            Admins add people and set roles. A role change applies at once.
          </p>
          <Client screen="users" users={users} currentUserId={staff.user.id} {...places} />
        </div>
      </Shell>
    );
  }

  /** The Settings screen's tabs, where there's more than one: the site's own settings and, for admins, approvals. */
  const SettingsTabs = ({ staff, current }: { staff: Staff; current: 'site' | 'approvals' }) =>
    siteSettings && staff.role === 'admin' ? (
      <nav className="cera-tabs" aria-label="Settings">
        <a href={`${basePath}/settings`} {...(current === 'site' && { 'aria-current': 'page' as const })}>
          Site
        </a>
        <a href={`${basePath}/settings/approvals`} {...(current === 'approvals' && { 'aria-current': 'page' as const })}>
          Approvals
        </a>
      </nav>
    ) : null;

  /** The site's own settings (defineSettings). */
  async function SiteSettings({ definition }: { definition: AnySettings }) {
    const staff = await requireStaff(definition.role);
    const { values, version } = await getStoredSettings(staff.client, { site: staff.site });
    return (
      <Shell staff={staff} active="settings">
        <div className="cera-screen">
          <Head section="Site" title="Settings" />
          <SettingsTabs staff={staff} current="site" />
          <Client screen="site-settings" values={values} version={version} icons={Boolean(icons)} {...places} />
        </div>
      </Shell>
    );
  }

  async function ApprovalSettings() {
    const staff = await requireStaff('admin');
    const [{ settings, version }, users] = await Promise.all([getApprovalSettings(staff.client, { site: staff.site }), listCeraUsers(serviceClient(), { site: staff.site, members: true })]);
    return (
      <Shell staff={staff} active="settings">
        <div className="cera-screen">
          <Head section="Site" title="Settings" />
          <SettingsTabs staff={staff} current="approvals" />
          <Client
            screen="settings"
            settings={settings}
            version={version}
            types={contentTypes
              .filter((contentType) => contentType.publishable !== false)
              .map((contentType) => ({ name: contentType.name, title: adminTitleOf(contentType), ...(contentType.editRoles && { editRoles: contentType.editRoles }) }))}
            people={Object.fromEntries(CERA_ROLES.map((role) => [role, users.filter((user) => user.role === role).length]))}
            {...places}
          />
        </div>
      </Shell>
    );
  }

  async function Media() {
    const staff = await requireStaff();
    return (
      <Shell staff={staff} active="media">
        <div className="cera-screen">
          <Head section="Library" title="Media" />
          <Client screen="media" canEdit={roleAtLeast(staff.role, 'editor')} {...places} />
        </div>
      </Shell>
    );
  }

  /** What visitors sent through forms. Admins and editors only: it's personal data. */
  async function Submissions({ searchParams }: { searchParams: Record<string, string | undefined> }) {
    const staff = await requireStaff('editor');
    const formId = searchParams.form && UUID.test(searchParams.form) ? searchParams.form : undefined;
    const before = searchParams.before && !Number.isNaN(Date.parse(searchParams.before)) ? searchParams.before : undefined;
    const [forms, submissions] = await Promise.all([
      listPages(staff.client, { contentType: formType.name, site: staff.site }),
      // One extra, to know whether there are older ones.
      listSubmissions(staff.client, { formId, before, limit: SUBMISSIONS_BATCH + 1, site: staff.site }),
    ]);
    const shown = submissions.slice(0, SUBMISSIONS_BATCH);
    const query = (extra: Record<string, string | undefined>) => {
      const params = new URLSearchParams(Object.entries({ form: formId, ...extra }).filter((entry): entry is [string, string] => Boolean(entry[1])));
      return params.size ? `?${params}` : '';
    };
    return (
      <Shell staff={staff} active="submissions">
        <div className="cera-screen">
          <Head section="Content" title="Submissions" />
          <Client
            key={`${formId ?? ''}-${before ?? ''}`}
            screen="submissions"
            submissions={shown}
            forms={forms.map((form) => ({ id: form.id, title: form.title, slug: form.slug }))}
            formId={formId}
            canDelete
            csvHref={`${siteApi}/submissions.csv${query({})}`}
            olderHref={submissions.length > SUBMISSIONS_BATCH ? `${basePath}/submissions${query({ before: shown[shown.length - 1]!.createdAt })}` : undefined}
            newestHref={before ? `${basePath}/submissions${query({})}` : undefined}
            {...places}
          />
        </div>
      </Shell>
    );
  }

  /** Every admin screen, by its address: `app/admin/[[...path]]/page.tsx` exports it. */
  async function Page({ params, searchParams }: Params) {
    const path = (await params).path ?? [];
    const query = flat((await searchParams) ?? {});
    const [first, second] = path;

    if (!first) {
      // The admin's home: the first content type's list, keeping ?error= and ?deleted=.
      const kept = new URLSearchParams(Object.entries(query).filter((entry): entry is [string, string] => entry[1] !== undefined)).toString();
      redirect(kept ? `${screens.homePath}?${kept}` : screens.homePath);
    }
    if (path.length === 1) {
      switch (first) {
        case 'login':
          return <Client screen="login" notice={query.error === 'no-role' ? 'This account has no Cera role. Ask an admin to give it one.' : undefined} {...places} />;
        case 'account':
          return <Account />;
        case 'users':
          return <People />;
        case 'settings':
          return siteSettings ? <SiteSettings definition={siteSettings} /> : <ApprovalSettings />;
        case 'approvals':
          return <screens.ApprovalsScreen />;
        case 'media':
          return <Media />;
        case 'submissions':
          return <Submissions searchParams={query} />;
      }
    }
    if (path.length === 2 && first === 'settings' && second === 'approvals') return <ApprovalSettings />;
    const own = Object.hasOwn(ownScreens, first) ? ownScreens[first] : undefined;
    if (own) {
      const staff = await requireStaff(own.role);
      return own.render({ staff, path: path.slice(1), searchParams: query, Shell });
    }
    if (path.length === 1) return <screens.ListScreen path={first} error={query.error} deleted={query.deleted} />;
    if (path.length === 2 && second === 'new') return <screens.NewScreen path={first} />;
    if (path.length === 2) return <screens.EditScreen path={first} id={second!} />;
    notFound();
  }

  /** Each screen's title, for the browser tab. */
  async function generateMetadata({ params }: Params): Promise<{ title: string }> {
    const path = (await params).path ?? [];
    const [first, second] = path;
    const titles: Record<string, string> = { login: 'Sign in', account: 'Account', users: 'People', settings: 'Settings', approvals: 'Approvals', media: 'Media', submissions: 'Submissions' };
    if (!first) return { title: 'Cera admin' };
    if (path.length === 1 && titles[first]) return { title: titles[first] };
    if (path.length === 2 && first === 'settings' && second === 'approvals') return { title: 'Approval settings' };
    const own = Object.hasOwn(ownScreens, first) ? ownScreens[first] : undefined;
    if (own) return { title: typeof own.title === 'function' ? own.title(path.slice(1)) : own.title };
    return screens.metadataFor(first, path.length === 1 ? 'list' : second === 'new' ? 'new' : 'edit');
  }

  /* ---------------------------------------------------------------- */
  /* Route handlers                                                    */
  /* ---------------------------------------------------------------- */

  const secrets = {
    preview: options.secrets?.preview ?? (() => process.env.CERA_PREVIEW_SECRET),
    cron: options.secrets?.cron ?? (() => process.env.CRON_SECRET),
    forms: options.secrets?.forms ?? (() => process.env.SUPABASE_SECRET_KEY),
  };
  const forms = createFormHandler({
    client: serviceClient,
    secret: () => {
      const key = secrets.forms();
      if (!key) throw new Error('Missing environment variable SUPABASE_SECRET_KEY (or createCera secrets.forms).');
      return key;
    },
    sendEmails,
    ...(scope && { site: scope.id }),
  });
  const search = createSearchHandler({
    client: publicClient,
    draftClient: serviceClient,
    isDraft: async () => (await draftMode()).isEnabled,
    contentTypes,
    ...(scope && { site: async () => ({ id: await scope.id(), base: await scope.base() }) }),
    cache: (key, run) => cacheLive(`search:${key}`, run, cached)(),
  });
  const cleanup = createCleanupHandler({ client: serviceClient, secret: secrets.cron });
  // Outside tools preview with the shared secret (?secret=…&slug=about); the admin with its session, so the secret never reaches a browser.
  // A site of several is previewed on the host the request came to, under its prefix there.
  const previewBase = scope && { base: () => baseFor(true) };
  const draft = createPreviewHandler({ authorize: previewSecret(secrets.preview), ...previewBase });
  const preview = createPreviewHandler({ authorize: async () => Boolean(await requireStaff()), ...previewBase });
  const exitPreview = createExitPreviewHandler();
  const csv = createSubmissionsExportHandler({ client: async () => (await requireStaff('editor')).client });

  async function signOut(): Promise<Response> {
    await (await auth.userClient()).auth.signOut();
    return new Response(null, { status: 303, headers: { Location: `${adminRoot}/login` } });
  }

  type Handler = (request: Request) => Promise<Response>;
  const handlers: Record<string, { GET?: Handler; POST?: Handler }> = {
    forms: { GET: forms.GET, POST: forms.POST },
    search: { GET: search.GET },
    cleanup: { GET: cleanup.GET },
    draft: { GET: draft.GET },
    preview: { GET: preview.GET },
    'exit-preview': { GET: exitPreview.GET },
    'submissions.csv': { GET: csv.GET },
    'sign-out': { POST: signOut },
  };
  const dispatch = (method: 'GET' | 'POST') => async (request: Request, context: { params: Promise<{ path?: string[] }> }) => {
    const path = (await context.params).path ?? [];
    const route = path.length === 1 && Object.hasOwn(handlers, path[0]!) ? handlers[path[0]!] : undefined;
    if (!route) return new Response('Not found.', { status: 404 });
    const handler = route[method];
    return handler ? handler(request) : new Response('Method not allowed.', { status: 405, headers: { Allow: Object.keys(route).join(', ') } });
  };

  /**
   * Runs one of the admin's actions by name: the site's server action calls
   * it (a 'use server' file must be the site's). Every action checks who is
   * signed in and what their role allows itself.
   */
  async function runAction(name: string, args: unknown[]): Promise<unknown> {
    if (!Object.hasOwn(actions, name)) throw new Error(`Cera has no admin action "${name}".`);
    const action = actions[name as keyof AdminActions] as (...callArguments: unknown[]) => Promise<unknown>;
    return action(...(Array.isArray(args) ? args : []));
  }

  /* ---------------------------------------------------------------- */
  /* The public site                                                   */
  /* ---------------------------------------------------------------- */

  // The same as createSite makes (./site.ts), so the two read and cache alike.
  const pages = sitePages({ contentTypes, ...(options.views && { views: options.views }), icons, publicClient, serviceClient, apiPath }, place);

  return {
    Page,
    generateMetadata,
    routes: { GET: dispatch('GET'), POST: dispatch('POST') },
    runAction,
    actions,
    screens,
    ...pages,
    /** The signed-in person with at least this role on this site, or a redirect; and a client acting as them. */
    requireStaff,
    userClient: auth.userClient,
  };
}

/** What createCera returns for one site. */
export type Cera<Types extends readonly AnyContentType[] = readonly AnyContentType[]> = ReturnType<typeof createOne<Types>>;

/** What createCera returns for several: the default site's (as for one site), and each site's by key. */
export type CeraNetwork = Cera & {
  /**
   * One site's pages, menus, link prefix and the rest, by its key, with its
   * admin. A site's own pages use createSite (cera/next/site) instead, so
   * they don't import this one's admin (see createCera).
   */
  site: (key: string) => Cera;
  /** The keys of the sites defined in code. */
  siteKeys: string[];
  /** The sites as the database has them (cached for a minute). */
  siteList: () => Promise<SiteInfo[]>;
};

export function createCera(options: CeraNetworkOptions): CeraNetwork;
export function createCera<const Types extends readonly AnyContentType[]>(options: CeraOptions<Types>): Cera<Types>;
export function createCera(options: CeraOptions | CeraNetworkOptions): Cera | CeraNetwork {
  if (!('sites' in options)) return createOne(options);

  const { sites, siteList: ownList, sitesChanged: ownChanged, Client: sharedClient, auth: authFor, ...shared } = options;
  if (sites.length === 0) throw new Error('createCera: `sites` is empty. Define at least one site (defineSite).');
  // Who is signed in is asked per site (their role differs), which one `auth` for all couldn't say.
  if (authFor && typeof authFor !== 'function') throw new Error('createCera: with `sites`, `auth` is a function that makes each site’s (it’s given the site), because a person’s role differs by site.');
  const adminRoot = shared.basePath ?? '/admin';
  const apiPath = shared.apiPath ?? '/api/cera';
  const serviceClient = shared.serviceClient ?? serviceClientFromEnv;
  const siteList = ownList ?? cachedSites(serviceClient);
  const built = new Map<string, Cera>();
  const clients = new Map<string, ComponentType<AdminScreenProps>>();
  for (const { key, Client: ownClient, ...own } of sites) {
    if (!SITE_KEY.test(key) || NOT_A_SITE.has(key)) throw new Error(`createCera: "${key}" can't be a site's key. Use lowercase letters, digits and hyphens (not "login" or "network").`);
    if (built.has(key)) throw new Error(`createCera: two sites have the key "${key}".`);
    const Client = ownClient ?? sharedClient;
    if (!Client) throw new Error(`createCera: the site "${key}" has no Client. Give it one (defineSite), or give createCera one for every site.`);
    clients.set(key, Client);
    const id = async () => {
      const found = (await siteList()).find((site) => site.key === key);
      if (!found) throw new Error(`createCera: the site "${key}" isn't in the database.`);
      return found.id;
    };
    built.set(key, createOne({ ...shared, ...own, Client, ...(authFor && { auth: authFor({ key, id }) }) } as CeraOptions, { key, sites: siteList, keys: () => [...built.keys()] }) as Cera);
  }
  // The addresses with no site in them belong to the default site.
  const mainKey = built.has('default') ? 'default' : sites[0]!.key;
  const main = built.get(mainKey)!;
  const network = createNetworkAdmin({
    keys: [mainKey, ...[...built.keys()].filter((key) => key !== mainKey)],
    requireStaff: main.requireStaff,
    userClient: main.userClient,
    Shell: main.screens.Shell,
    Client: clients.get(mainKey)!,
    serviceClient,
    siteList,
    host: requestHost,
    adminRoot,
    apiPath,
    ...(ownChanged && { changed: ownChanged }),
  });

  /** A site's own endpoints are under /sites/<key>; the rest are the default site's. */
  const dispatch = (method: 'GET' | 'POST') => async (request: Request, context: { params: Promise<{ path?: string[] }> }) => {
    const path = (await context.params).path ?? [];
    const [first, key, ...rest] = path;
    if (first !== 'sites') return main.routes[method](request, context);
    const own = key ? built.get(key) : undefined;
    if (!own) return new Response('Not found.', { status: 404 });
    return own.routes[method](request, { params: Promise.resolve({ path: rest }) });
  };

  /**
   * Every admin screen: `/admin` (the domain's site, or each person's first), `/admin/login`,
   * `/admin/network`, and each site's own under `/admin/<key>/…`.
   */
  async function Page({ params, searchParams }: Params) {
    const [first, ...rest] = (await params).path ?? [];
    if (!first) return network.Home({ query: flat((await searchParams) ?? {}) });
    if (first === 'login' && rest.length === 0) return main.Page({ params: Promise.resolve({ path: ['login'] }), searchParams });
    if (first === 'network' && rest.length === 0) return network.Screen();
    const own = built.get(first);
    if (!own) notFound();
    // Defined in code but not in the database yet: the Network screen adds it.
    if (!(await siteList()).some((site) => site.key === first)) redirect(`${adminRoot}/network`);
    return own.Page({ params: Promise.resolve({ path: rest }), searchParams });
  }

  async function generateMetadata({ params }: Params): Promise<{ title: string }> {
    const [first, ...rest] = (await params).path ?? [];
    if (first === 'login' && rest.length === 0) return { title: 'Sign in' };
    if (first === 'network' && rest.length === 0) return { title: 'Network' };
    const own = first ? built.get(first) : undefined;
    return own ? own.generateMetadata({ params: Promise.resolve({ path: rest }) }) : { title: 'Cera admin' };
  }

  /**
   * Runs an admin action for the site it names: `shop:savePage` is the
   * shop's savePage, checked against the person's role on the shop.
   * `network:<name>` is one of the Network screen's.
   */
  async function runAction(name: string, args: unknown[]): Promise<unknown> {
    const at = String(name).indexOf(':');
    if (at === -1) return main.runAction(name, args);
    const [key, action] = [name.slice(0, at), name.slice(at + 1)];
    if (key === 'network') {
      if (!Object.hasOwn(network.actions, action)) throw new Error(`Cera has no network action "${action}".`);
      return (network.actions[action as keyof typeof network.actions] as (...callArguments: unknown[]) => Promise<unknown>)(...(Array.isArray(args) ? args : []));
    }
    const own = built.get(key);
    if (!own) throw new Error(`Cera has no site "${key}".`);
    return own.runAction(action, args);
  }

  return {
    ...main,
    Page,
    generateMetadata,
    runAction,
    routes: { GET: dispatch('GET'), POST: dispatch('POST') },
    site(key: string) {
      const found = built.get(key);
      if (!found) throw new Error(`createCera: no site "${key}". Defined: ${[...built.keys()].join(', ')}.`);
      return found;
    },
    siteKeys: [...built.keys()],
    siteList,
  };
}

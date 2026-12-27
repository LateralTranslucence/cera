/**
 * A site's public side: its pages, metadata, menus, links, load context and
 * preview banner. createSite (./site.ts) makes one on its own, for a site's
 * layout, page and views; createCera (./cera.tsx) makes the same with its
 * admin around it. Both build it here, so they read the same rows under the
 * same cache keys and tags, and publishing in the admin drops what either
 * kept.
 *
 * Nothing here may import the admin: not ./admin-screens, ./admin-actions,
 * ./network, ./team or ./auth, nor ../admin/. Next sends the browser every
 * client component a route's server modules import, drawn or not, and the
 * site's pages import this (test/site-entry.test.ts checks).
 */
import { cache, type ComponentType } from 'react';
import { draftMode, headers } from 'next/headers';
import { notFound } from 'next/navigation';
import type { SupabaseClient } from '@supabase/supabase-js';
import { matchRoute, rootTypeOf, type AnyContentType } from '../content-type.ts';
import type { PageIssue } from '../document.ts';
import { readSettings, type AnySettings, type SettingsOf } from '../settings.ts';
import { baseOfSegment, siteBase, withBase, type SiteInfo } from '../sites.ts';
import { iconType } from '../icons/icon-type.ts';
import { createIconLibrary, type IconLibrary } from '../icons/library.ts';
import { lucideIcons } from '../icons/lucide.ts';
import { menuType } from '../menus/menu-type.ts';
import type { MenuLink } from '../menus/model.ts';
import { mediaUrl } from '../media-url.ts';
import { landingPage } from '../pages/landing-page.ts';
import { simplePage } from '../pages/simple-page.ts';
import { LandingPageView, SimplePageView } from '../pages/views.tsx';
import { findDraftPage, findPublishedPage, getMenu, getRevisionPage, getStoredSettings, supabaseIcons } from '../supabase/index.ts';
import { cacheLive, createLoadContexts, type SiteScope } from './cache.ts';
import { ExitPreviewLink } from './ExitPreviewLink.tsx';
import { pageMetadata } from './metadata.ts';
import { previewedVersion } from './preview.ts';
import { defineViews, type ViewProps, type Views } from './views.ts';

/** A site's key: lowercase letters, digits and hyphens. */
export const SITE_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
/** First parts of the admin's address that aren't a site's: /admin/login and /admin/network. */
export const NOT_A_SITE = new Set(['login', 'network']);

/** The site's icon sets: `draft` includes the site's own icons' working copies, `site` is the site's id in an install with several. */
export type SiteIcons = (client: SupabaseClient, draft: boolean, site?: string) => IconLibrary;

/** What a site's public side is made from: its content types and what changes what its pages show or where they post. */
export interface PublicSiteOptions<Types extends readonly AnyContentType[] = readonly AnyContentType[]> {
  contentTypes: Types;
  /**
   * Which component shows each routed type's pages on the site (`SitePage`),
   * by type name. Cera's landing and simple pages (cera/pages), and types
   * extended from them, have views already; naming one here replaces it.
   */
  views?: Views<Types>;
  /**
   * The site's icon sets, in the picker's order. Default: the Icon type's
   * icons (when the site has it), then Lucide. `false` for none.
   */
  icons?: SiteIcons | false;
  /** Reads live pages: the anonymous (publishable key) client. Default: from the environment. */
  publicClient?: () => SupabaseClient;
  /** Reads working copies in draft-mode preview: the secret-key client. Default: from the environment (SUPABASE_SECRET_KEY). */
  serviceClient?: () => SupabaseClient;
  /** Where Cera's route handlers are mounted (forms post and searches ask there). Default `/api/cera`. */
  apiPath?: string;
}

/** Which of several sites this is: its key, and the sites as the database has them. */
export interface SiteNetwork {
  key: string;
  sites: () => Promise<SiteInfo[]>;
}

/**
 * A layout's or page's params, as `loadMenu` and `href` take them: `base`
 * is the route's `[base]` segment (app/sites/<key>/[base]/…), which the
 * proxy fills in. Without it they read the request's host, which makes the
 * page render per request.
 */
export type SiteParams = { base?: string } | Promise<{ base?: string }>;

/** A site route's params and search params, as Next gives them. */
export type RouteParams = { params: Promise<{ base?: string; path?: string[] }>; searchParams?: Promise<Record<string, string | string[] | undefined>> };

/** Whether this request is a draft-mode preview; false outside a request. */
export async function inPreview(): Promise<boolean> {
  try {
    return (await draftMode()).isEnabled;
  } catch {
    return false;
  }
}

/** The host the visitor asked for, or undefined outside a request. */
export async function requestHost(): Promise<string | undefined> {
  try {
    const request = await headers();
    return request.get('x-forwarded-host') ?? request.get('host') ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Where a site is, for one site of several: the database's row for it, what
 * its addresses start with, and the scope its cache and reads are kept
 * under. With one site (no `network`) there's no row to read, every address
 * starts at the root, and the cache isn't kept per site.
 */
export function sitePlace(network?: SiteNetwork) {
  /** This site as the database has it, when it's one of several. */
  async function siteInfo(): Promise<SiteInfo> {
    const found = (await network!.sites()).find((site) => site.key === network!.key);
    if (!found) throw new Error(`createCera: the site "${network!.key}" isn't in the database. Add a row to cera_sites with that key (it can take a minute to show).`);
    return found;
  }
  /**
   * What the site's addresses start with on this host; in preview, a site
   * with a domain is under its prefix here. The default site's start at the
   * root on every host, so its pages don't ask for the host (which would
   * make them render per request).
   */
  const baseFor = async (preview: boolean) => {
    const info = await siteInfo();
    return info.isDefault ? '' : siteBase(await network!.sites(), info, await requestHost(), { preview });
  };
  const scope: SiteScope | undefined = network && {
    key: network.key,
    id: async () => (await siteInfo()).id,
    base: async () => baseFor(await inPreview()),
  };
  /**
   * What links start with: from the route's `[base]` segment when there is
   * one (the proxy puts it in the address), else from the request's host. A
   * segment that isn't a base is not found.
   */
  const baseIn = async (params?: SiteParams): Promise<string> => {
    if (!scope) return '';
    const segment = params && (await params).base;
    if (segment === undefined) return scope.base();
    const base = baseOfSegment(segment);
    if (base === null) notFound();
    return base;
  };
  /**
   * The public site has nothing to show while its row isn't in the site list:
   * a row added outside the admin takes up to a minute to appear, and the
   * proxy can know it first. Not found, rather than an error.
   */
  const listedOrNotFound = async () => {
    if (network && !(await network.sites()).some((site) => site.key === network.key)) notFound();
  };
  return { network, siteInfo, baseFor, scope, baseIn, listedOrNotFound };
}

export type SitePlace = ReturnType<typeof sitePlace>;

/** The site's icon sets: its own, or the Icon type's icons (when the site has it) then Lucide; undefined for none. */
export function siteIcons(contentTypes: readonly AnyContentType[], icons: SiteIcons | false | undefined): SiteIcons | undefined {
  if (icons === false) return undefined;
  if (icons) return icons;
  const hasIconType = contentTypes.some((contentType) => contentType.name === iconType.name);
  return (client, draft, site) => createIconLibrary(hasIconType ? [supabaseIcons(client, { draft, site }), lucideIcons] : [lucideIcons]);
}

/** Cera's views for its own page types, by the type they're built on. */
const builtInViews = new Map<AnyContentType, ComponentType<ViewProps<AnyContentType>>>([
  [landingPage, LandingPageView as ComponentType<ViewProps<AnyContentType>>],
  [simplePage, SimplePageView as ComponentType<ViewProps<AnyContentType>>],
]);

/**
 * The site's public side, where `place` says it is. `publicClient`,
 * `serviceClient` and `icons` are already settled (createCera and
 * createSite fill in the defaults).
 */
export function sitePages<const Types extends readonly AnyContentType[]>(
  options: Omit<PublicSiteOptions<Types>, 'icons' | 'publicClient' | 'serviceClient'> & { publicClient: () => SupabaseClient; serviceClient: () => SupabaseClient; icons: SiteIcons | undefined },
  place: SitePlace,
) {
  const { contentTypes, publicClient, serviceClient, icons } = options;
  const { network, siteInfo, scope, baseIn, listedOrNotFound } = place;
  const apiPath = options.apiPath ?? '/api/cera';
  /** Cera's endpoints for this site: under /sites/<key> when it's one of several. */
  const siteApi = scope ? `${apiPath}/sites/${scope.key}` : apiPath;
  const siteId = async () => scope?.id();
  const cached = { site: scope?.key };
  const menusType = contentTypes.find((contentType) => contentType.name === menuType.name);

  const views = defineViews(contentTypes, {
    ...Object.fromEntries(contentTypes.flatMap((contentType) => (builtInViews.has(rootTypeOf(contentType)) ? [[contentType.name, builtInViews.get(rootTypeOf(contentType))!]] : []))),
    ...options.views,
  } as Views<Types>);
  /** How panels' `load` looks up linked pages, forms, icons and searches: live (cached) for visitors, working copies in draft mode. */
  const loadContext = createLoadContexts({
    contentTypes,
    publicClient,
    serviceClient,
    ...(icons && { icons }),
    ...(scope && { site: scope }),
    endpoints: { forms: `${siteApi}/forms`, search: `${siteApi}/search` },
  });

  const logIssue = (slug: string) => (issue: PageIssue) => console.warn(`cera: [${slug}] ${issue.severity} ${issue.code} at ${issue.path.join('.')}: ${issue.message}`);
  /** The content types routed at `route` (e.g. `/[slug]`). */
  const typesAt = (route: string) => views.routedTypes.filter((contentType) => contentType.route === route);
  // Live reads go through Next's data cache (tag cera:pages, and the site's own); publishing clears it. Issues are logged on a real read, not a cache hit.
  const publishedPage = cacheLive(
    'routed-page',
    (site: string | undefined, route: string, slug: string) => findPublishedPage(publicClient(), typesAt(route), slug, { onIssue: logIssue(slug), site }),
    cached,
  );

  /** Keyed by the address as a string, so the page and its metadata share one read per request. */
  const pageAt = cache(async (address: string) => {
    const match = matchRoute(views.routedTypes, address ? address.split('/') : []);
    if (!match) return null;
    const { types, slug } = match;
    await listedOrNotFound();
    const { isEnabled: draft } = await draftMode();
    const site = await siteId();
    const working = draft ? await findDraftPage(serviceClient(), types, slug, { onIssue: logIssue(slug), site }) : await publishedPage(site, types[0]!.route!, slug);
    const wanted = draft && working ? await previewedVersion() : null;
    const old = wanted && wanted.pageId === working!.page.id ? await getRevisionPage(serviceClient(), types, wanted.pageId, wanted.version, { onIssue: logIssue(slug), site }) : null;
    const found = old ?? working;
    if (!found) return null;
    const contentType = types.find((routedType) => routedType.name === found.type)!;
    if (!draft && contentType.hidden?.(found.page as never)) return null;
    return { ...found, draft, version: old ? wanted!.version : undefined };
  });

  /**
   * The page at an address, of whichever type is routed there (each type's
   * `route`; `/` is the page whose type's `url` gives it): the live revision
   * (cached), the working copy in draft mode, or an old version History asked
   * to preview. Null when there's nothing to show (nothing routed there,
   * missing, or hidden outside draft mode). `path` is the address's segments.
   */
  const loadPage = (path: readonly string[]) => pageAt(path.join('/'));

  /**
   * A site page's address within the site, and what its links start with,
   * from the route's params. The default site's (and one site's) are at the
   * root. Any other site's route is app/sites/<key>/[base]/[[...path]]: the
   * proxy rewrote the address to /sites/<key>/<base>/<path>. A route file
   * from before `[base]` (app/sites/<key>/[[...path]]) gets the base as the
   * path's first segment instead, and still works.
   */
  async function placeOf(params: RouteParams['params']): Promise<{ path: string[]; base: string }> {
    const { base: segment, path = [] } = await params;
    if (!network) return { path, base: '' };
    await listedOrNotFound();
    if ((await siteInfo()).isDefault) return { path, base: '' };
    if (segment !== undefined) return { path, base: await baseIn({ base: segment }) };
    const [first, ...rest] = path;
    const base = baseOfSegment(first);
    if (base === null) notFound();
    return { path: rest, base };
  }

  /**
   * Every page of the site, at the addresses its type's `route` gives it:
   * `app/(site)/[[...path]]/page.tsx` exports it (another site's,
   * `app/sites/<key>/[base]/[[...path]]/page.tsx`). It reads nothing from
   * the request but draft mode, so a published page is rendered once and
   * kept until something is published (see ./cache.ts).
   */
  async function SitePage({ params }: RouteParams) {
    const { path, base } = await placeOf(params);
    const loaded = await loadPage(path);
    if (!loaded) notFound();
    const View = views.viewFor(loaded.type);
    return <View page={loaded.page as never} contentType={views.typeOf(loaded.type)} loadContext={loadContext(loaded.draft, base)} />;
  }

  /** Each page's title, description, image and robots (the type's `seo`). */
  async function siteMetadata({ params }: RouteParams) {
    const loaded = await loadPage((await placeOf(params)).path);
    return loaded ? pageMetadata(views.typeOf(loaded.type), loaded.page as never, { mediaUrl }) : {};
  }

  /**
   * The site's routes' generateStaticParams: none ahead of time, so each page
   * is rendered on its first visit and then kept (until something is
   * published). Next needs one to keep pages whose address has a dynamic
   * segment.
   */
  async function staticParams(): Promise<Array<{ base?: string; path?: string[] }>> {
    return [];
  }

  /** Live menus go through the data cache with the pages, so publishing a menu or a page it links to refreshes them. */
  const liveMenu = cacheLive(
    'menu',
    (site: string | undefined, base: string, slug: string) => {
      const client = publicClient();
      return getMenu(client, menusType!, slug, { contentTypes, site, base, ...(icons && { icons: icons(client, false, site) }) });
    },
    cached,
  );

  /** One menu, by its ID and what links start with: once per request. */
  const menuAt = cache(async (slug: string, base: string): Promise<MenuLink[]> => {
    const { isEnabled: draft } = await draftMode();
    const site = await siteId();
    if (!draft) return liveMenu(site, base, slug);
    const client = serviceClient();
    return getMenu(client, menusType!, slug, { contentTypes, draft: true, version: await previewedVersion(), site, base, ...(icons && { icons: icons(client, true, site) }) });
  });

  /**
   * The menu with this ID (the Menu ID in the admin) as links: live, or the
   * working copy in draft-mode preview (or the version History or an
   * approval asked to preview). Empty when there's no such menu.
   *
   * In a layout of a site other than the default one, pass the layout's
   * `params`: its `[base]` says what links start with, so the page needn't
   * ask for the host and can be kept (`loadMenu('main', params)`).
   */
  async function loadMenu(slug: string, params?: SiteParams): Promise<MenuLink[]> {
    if (!menusType) throw new Error('createCera: loadMenu needs the Menu content type (menuType from @lateraltranslucence/cera/menus) in contentTypes.');
    await listedOrNotFound();
    return menuAt(slug, await baseIn(params));
  }

  /**
   * An address on this site, as a link: `/about` is `/shop/about` where the
   * site is served under a prefix, and unchanged on its own domain. For links
   * a layout writes itself (the logo's, say). Pass the layout's `params`, as
   * for loadMenu (`href('/', params)`).
   */
  const href = async (path = '/', params?: SiteParams): Promise<string> => {
    await listedOrNotFound();
    return withBase(await baseIn(params), path);
  };

  /** Says so in draft-mode preview, with a link out of it. Nothing otherwise. Styled by `.draft-banner`. */
  async function PreviewBanner() {
    const { isEnabled: draft } = await draftMode();
    if (!draft) return null;
    const version = await previewedVersion();
    return (
      <div className="draft-banner" role="status">
        {version ? `Previewing version ${version.version} of a page, from its history. Other pages show unpublished changes.` : 'Previewing unpublished changes.'}{' '}
        <ExitPreviewLink endpoint={`${apiPath}/exit-preview`} />
      </div>
    );
  }

  /** The settings as stored, kept with the live pages: saving them in the admin drops both. Read with the secret key, since visitors can't read them. */
  const storedSettings = cacheLive('settings', async (site: string | undefined) => (await getStoredSettings(serviceClient(), { site })).values, cached);

  /**
   * The site's settings (defineSettings), typed by the definition, with
   * defaults filled in. There's no draft of them: preview shows them as saved.
   * Server only, so what a page doesn't show stays private.
   */
  async function loadSettings<Definition extends AnySettings>(definition: Definition): Promise<SettingsOf<Definition>> {
    await listedOrNotFound();
    return readSettings(definition, await storedSettings(await siteId()));
  }

  return { SitePage, siteMetadata, staticParams, loadPage, loadMenu, loadSettings, loadContext, PreviewBanner, views, href };
}

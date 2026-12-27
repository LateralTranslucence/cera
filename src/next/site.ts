/**
 * `@lateraltranslucence/cera/next/site` — a site's public side, without the
 * admin: its pages, metadata, menus, links, load context and preview banner.
 * What a site's layout, page and views import.
 *
 *   // cera/public.tsx (or the site's site.tsx)
 *   import 'server-only';
 *   import { createSite } from '@lateraltranslucence/cera/next/site';
 *
 *   // One site:
 *   export const site = createSite({ contentTypes, views });
 *   // One of several (its defineSite, with its key):
 *   export const shop = createSite(shopSite);
 *
 *   // app/(site)/[[...path]]/page.tsx
 *   export default site.SitePage;
 *   export const generateMetadata = site.siteMetadata;
 *   export const generateStaticParams = site.staticParams;
 *
 * It gives what `cera.site(key)` gives in cera/server.tsx (SitePage,
 * siteMetadata, staticParams, loadPage, loadMenu, loadSettings,
 * loadContext, PreviewBanner, href, views) and nothing of the admin's: no screens,
 * actions, route handlers or signing in, and no `Client`. It imports none
 * of them either. That matters because Next sends the browser every client
 * component a route's server modules import, drawn or not: built with
 * createCera, even a Cera for one site, a site's pages brought the admin's
 * sidebar, lists and approval screens to every visitor.
 *
 * It reads the same rows as createCera, under the same cache keys and tags,
 * so publishing in the admin drops the pages it kept. The cache is kept per
 * site when there are several, so make it the way cera/server.tsx's Cera is
 * made: a site with a `key` (defineSite's) once createCera there lists
 * `sites`, and without a key while there is one site. Made the other way,
 * the two keep pages apart, and publishing wouldn't drop the site's.
 *
 * Give it the options of cera/server.tsx's that change what a page shows or
 * where it posts: `views` and `icons` with the site, `publicClient`,
 * `serviceClient` and `apiPath` in the second argument.
 *
 * It also has what a site's site.tsx, layout and views use from Cera's
 * React side (defineSite, NavMenu, Panels, PanelBoundary, jsonLdString,
 * pageMetadata, the view types): take them from here, not from
 * `@lateraltranslucence/cera/next`. That one has createCera too, and Next
 * counts what a module re-exports, used or not, so importing NavMenu from
 * it brings the admin's screens back.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AnyContentType } from '../content-type.ts';
import type { AnySettings } from '../settings.ts';
import type { SiteInfo } from '../sites.ts';
import { cachedSites } from './cache.ts';
import { publicClientFromEnv, serviceClientFromEnv } from './env.ts';
import { NOT_A_SITE, SITE_KEY, siteIcons, sitePages, sitePlace, type PublicSiteOptions } from './public-site.tsx';

export type { RouteParams, SiteIcons, SiteParams } from './public-site.tsx';
// What a site's site.tsx, layout and views use besides, so they needn't import cera/next (which brings createCera, and with it the admin's screens).
export { defineSite } from './define-site.ts';
export type { CeraSite } from './cera.tsx';
export { Panels, type PanelsProps } from './render.tsx';
export { PanelBoundary, type PanelBoundaryProps } from './PanelBoundary.tsx';
export { NavMenu } from './NavMenu.tsx';
export { ExitPreviewLink } from './ExitPreviewLink.tsx';
export { pageMetadata, jsonLdString, type PageMetadata, type MetadataOptions } from './metadata.ts';
export { defineViews, type DefinedViews, type ViewProps, type Views } from './views.ts';

/** The site: its content types, views and icons, and its key when it's one of several (a defineSite has all of these). */
export interface SiteDefinition<Types extends readonly AnyContentType[] = readonly AnyContentType[]> extends Pick<PublicSiteOptions<Types>, 'contentTypes' | 'views' | 'icons'> {
  /** The site's settings (defineSettings), as defineSite has them. The admin edits them; `loadSettings(definition)` reads them. */
  settings?: AnySettings;
  /**
   * The site's key in the database (cera_sites), when the install has
   * several sites (cera/server.tsx's createCera lists `sites`): its pages
   * are then cached, and dropped on publishing, under that key. Leave it out
   * while there is one site.
   */
  key?: string;
}

/** What createSite takes besides the site: the same as createCera's, where cera/server.tsx gives them. */
export interface CreateSiteOptions extends Pick<PublicSiteOptions, 'publicClient' | 'serviceClient' | 'apiPath'> {
  /** The sites as the database has them, for a site with a key. Default: read with the secret-key client, cached for a minute (as createCera's). */
  siteList?: () => Promise<SiteInfo[]>;
}

/** A site's public side, without the admin. */
export function createSite<const Types extends readonly AnyContentType[]>(site: SiteDefinition<Types>, options: CreateSiteOptions = {}) {
  const { key } = site;
  if (key !== undefined && (!SITE_KEY.test(key) || NOT_A_SITE.has(key))) {
    throw new Error(`createSite: "${key}" can't be a site's key. Use lowercase letters, digits and hyphens (not "login" or "network").`);
  }
  const publicClient: () => SupabaseClient = options.publicClient ?? publicClientFromEnv;
  const serviceClient: () => SupabaseClient = options.serviceClient ?? serviceClientFromEnv;
  const siteList = options.siteList ?? cachedSites(serviceClient);
  const place = sitePlace(key === undefined ? undefined : { key, sites: siteList });
  const pages = sitePages(
    {
      contentTypes: site.contentTypes,
      ...(site.views && { views: site.views }),
      icons: siteIcons(site.contentTypes, site.icons),
      publicClient,
      serviceClient,
      ...(options.apiPath && { apiPath: options.apiPath }),
    },
    place,
  );
  return {
    ...pages,
    /** The sites as the database has them (cached for a minute). */
    siteList,
  };
}

/** What createSite returns: a site's pages, menus, links and the rest, with no admin. */
export type PublicSite<Types extends readonly AnyContentType[] = readonly AnyContentType[]> = ReturnType<typeof createSite<Types>>;

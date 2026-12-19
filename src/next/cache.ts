/**
 * `@lateraltranslucence/cera/next/cache` — caching live page reads.
 *
 * Pages still render per request (draft mode needs the request), but the
 * database reads behind the live site go through Next's data cache, tagged
 * `cera:pages`:
 *
 *   const getLive = cacheLive('published-page', (slug: string) => getPublishedPage(publicClient(), contentType, slug));
 *
 * After a publish or unpublish, call `pagesChanged()` from the Server Action
 * that did it: the next request reads fresh data (Next's `updateTag`, built
 * for read-your-own-writes). A site's pages are invalidated together, because
 * a change to one page can show on others (Featured Post, Posts). With
 * several sites, each has its own tag as well (`cera:pages:<key>`), so
 * publishing on one leaves the others' caches alone.
 *
 * Changes made outside the admin (a seed script, SQL) show within
 * `revalidate` seconds, 300 by default.
 *
 * Only cache reads that are the same for every visitor: never the draft
 * preview, never anything read with the user's session.
 *
 * This uses `unstable_cache`, the data cache that works without Next 16's
 * Cache Components. Moving to `'use cache'` is a later step.
 */
import { unstable_cache, updateTag } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AnyContentType } from '../content-type.ts';
import type { IconGlyph, IconLibrary } from '../icons/index.ts';
import type { LoadContext } from '../panel.ts';
import type { SearchQuery, SearchSettings } from '../search/model.ts';
import type { SiteInfo } from '../sites.ts';
import { createFormResolver, createPageResolver, createSearchResolver, DEFAULT_FORM_ENDPOINT, DEFAULT_SEARCH_ENDPOINT, getLiveForm, listSites } from '../supabase/index.ts';

export const CERA_PAGES_TAG = 'cera:pages';
export const CERA_SITES_TAG = 'cera:sites';
export const DEFAULT_REVALIDATE_SECONDS = 300;

/** The tag for one site's live reads, by the site's key. */
export const sitePagesTag = (site: string) => `${CERA_PAGES_TAG}:${site}`;

/**
 * Wraps a live (published-only) read in Next's data cache. Its arguments
 * become part of the cache key. With `site` (a site's key) the read is that
 * site's: cached apart from other sites' and cleared by `pagesChanged(site)`.
 */
export function cacheLive<Args extends unknown[], Result>(
  name: string,
  read: (...callArguments: Args) => Promise<Result>,
  options: { revalidate?: number; site?: string } = {},
): (...callArguments: Args) => Promise<Result> {
  return unstable_cache(read, options.site ? ['cera', 'site', options.site, name] : ['cera', name], {
    tags: options.site ? [CERA_PAGES_TAG, sitePagesTag(options.site)] : [CERA_PAGES_TAG],
    revalidate: options.revalidate ?? DEFAULT_REVALIDATE_SECONDS,
  });
}

/**
 * Call from a Server Action after publishing or unpublishing: the next
 * request reads fresh pages. With a site's key, only that site's; without,
 * every site's.
 */
export function pagesChanged(site?: string): void {
  updateTag(site ? sitePagesTag(site) : CERA_PAGES_TAG);
}

/**
 * The install's sites and domains, cached for a minute: a new domain or
 * prefix shows within that. `service` makes the secret-key client.
 */
export function cachedSites(service: () => SupabaseClient): () => Promise<SiteInfo[]> {
  return unstable_cache(() => listSites(service()), ['cera', 'sites'], { tags: [CERA_SITES_TAG], revalidate: 60 });
}

/** Call after changing sites or their domains: the next request reads them again. */
export function sitesChanged(): void {
  updateTag(CERA_SITES_TAG);
}

/** One of several sites, as page loading needs it. */
export interface SiteScope {
  /** The site's key: its cache is kept apart under it. */
  key: string;
  /** The site's id. */
  id: () => Promise<string>;
  /** What its addresses start with for this request: '' or '/shop'. */
  base: () => Promise<string>;
}

export interface LoadContextsOptions {
  contentTypes: readonly AnyContentType[];
  /** Reads live pages: the anonymous (publishable key) client. */
  publicClient: () => SupabaseClient;
  /** Reads working copies in draft-mode preview: the secret-key client, behind draft mode. */
  serviceClient: () => SupabaseClient;
  /** The site's icon sets (see createIconLibrary); `draft` includes the site's own icons' working copies, `site` is its id when there are several. */
  icons?: (client: SupabaseClient, draft: boolean, site?: string) => IconLibrary;
  /** In an install with several sites: the one these pages belong to. */
  site?: SiteScope;
  /** Where forms post to and searches ask. Defaults: /api/cera/forms and /api/cera/search. */
  endpoints?: { forms?: string; search?: string };
}

/**
 * What panels' `load` reads through (linked pages, forms, icons, searches),
 * for the live site and for draft-mode preview. Live reads go through the
 * data cache like live pages (cleared by pagesChanged), so a panel's `load`
 * costs no database round trip on a cached page; preview reads working
 * copies, never cached. Clients are made per read, so `next build` can load
 * this without Supabase settings.
 *
 *   export const loadContextFor = createLoadContexts({ contentTypes, publicClient, serviceClient, icons: iconLibrary });
 *   <Panels … loadContext={loadContextFor(draft)} />
 */
export function createLoadContexts(options: LoadContextsOptions): (draft: boolean) => Pick<LoadContext, 'pages' | 'forms' | 'icons' | 'search' | 'draft'> {
  const { contentTypes, publicClient, serviceClient } = options;
  const scope = options.site;
  const cached = { site: scope?.key };
  const formEndpoint = options.endpoints?.forms ?? DEFAULT_FORM_ENDPOINT;
  const searchEndpoint = options.endpoints?.search ?? DEFAULT_SEARCH_ENDPOINT;
  /** The site's id and link prefix, which the cached reads take as arguments (they can't read the request themselves). */
  const where = async (): Promise<[site: string | undefined, base: string]> => (scope ? [await scope.id(), await scope.base()] : [undefined, '']);

  const linkedPages = cacheLive('linked-pages', (site: string | undefined, base: string, ids: string[]) => createPageResolver(publicClient(), contentTypes, { draft: false, site, base }).byIds(ids), cached);
  const form = cacheLive('form', (site: string | undefined, id: string) => getLiveForm(publicClient(), id, { site }), cached);
  // The cache holds plain arrays, so the Map is rebuilt after it.
  const glyphs = cacheLive('icons', async (site: string | undefined, values: string[]): Promise<IconGlyph[]> => [...(await options.icons!(publicClient(), false, site).byValues(values)).values()], cached);
  // Search settings and queries travel as JSON, so they can be cache keys.
  const searchForm = cacheLive(
    'search-form',
    (site: string | undefined, base: string, settings: string) => createSearchResolver(publicClient(), contentTypes, { draft: false, site, base }).describe(JSON.parse(settings) as SearchSettings),
    cached,
  );
  const searchResults = cacheLive(
    'search-results',
    (site: string | undefined, base: string, settings: string, query: string) =>
      createSearchResolver(publicClient(), contentTypes, { draft: false, site, base }).run(JSON.parse(settings) as SearchSettings, JSON.parse(query) as SearchQuery),
    cached,
  );

  const live: Pick<LoadContext, 'pages' | 'forms' | 'icons' | 'search' | 'draft'> = {
    pages: { byIds: async (ids) => linkedPages(...(await where()), [...ids]) },
    forms: { byId: async (id) => form((await where())[0], id), endpoint: formEndpoint },
    ...(options.icons && {
      icons: {
        async byValues(values: readonly string[]) {
          const sorted = [...new Set(values)].sort();
          return new Map((await glyphs((await where())[0], sorted)).map((glyph) => [glyph.value, glyph]));
        },
      },
    }),
    search: {
      endpoint: searchEndpoint,
      describe: async (settings) => searchForm(...(await where()), JSON.stringify(settings)),
      run: async (settings, query) => searchResults(...(await where()), JSON.stringify(settings), JSON.stringify(query)),
    },
    draft: false,
  };

  return (draft) => {
    if (!draft) return live;
    const client = serviceClient();
    // Made on first use: which site this is takes a read.
    let made: Promise<{ pages: LoadContext['pages']; forms: NonNullable<LoadContext['forms']>; icons?: IconLibrary; search: NonNullable<LoadContext['search']> }> | undefined;
    const resolvers = () =>
      (made ??= where().then(([site, base]) => ({
        pages: createPageResolver(client, contentTypes, { draft, site, base }),
        forms: createFormResolver(client, { draft, site, endpoint: formEndpoint }),
        ...(options.icons && { icons: options.icons(client, true, site) }),
        search: createSearchResolver(client, contentTypes, { draft, site, base, endpoint: searchEndpoint }),
      })));
    return {
      pages: { byIds: async (ids) => (await resolvers()).pages.byIds(ids) },
      forms: { byId: async (id) => (await resolvers()).forms.byId(id), endpoint: formEndpoint },
      ...(options.icons && { icons: { byValues: async (values: readonly string[]) => (await resolvers()).icons!.byValues(values) } }),
      search: {
        endpoint: searchEndpoint,
        describe: async (settings) => (await resolvers()).search.describe(settings),
        run: async (settings, query) => (await resolvers()).search.run(settings, query),
      },
      draft,
    };
  };
}

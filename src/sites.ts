/**
 * Several sites in one install: which site a request is for.
 *
 * A site is reached by one of its domains, or under its path prefix on the
 * default site's address:
 *
 *   shop.example.com/about      → the shop, by its domain
 *   example.com/shop/about      → the shop, by its prefix (when it has no domain)
 *   example.com/about           → the default site
 *
 * On a host that is no site's domain (localhost, a preview deployment) every
 * site is reached by a prefix: its own, or its key when it has none, so a
 * site that normally has a domain can still be opened there.
 *
 * In draft-mode preview the same holds on every host, so the admin can show
 * any site's unpublished pages from wherever it is open.
 *
 * Pure: the proxy (./next/proxy) and createCera use it with the sites read
 * from the database (listSites in ./supabase).
 */

/** A site as the database has it (cera_sites and cera_site_domains). */
export interface SiteInfo {
  id: string;
  /** Its name in code (defineSite's key). */
  key: string;
  name: string;
  /** Serves it at /<pathPrefix>/… on the default site's address. */
  pathPrefix: string | null;
  isDefault: boolean;
  /** Its hosts, lowercase and without a port. */
  domains: string[];
  /** The one its links and emails use. */
  primaryDomain?: string;
}

export interface SiteMatch {
  site: SiteInfo;
  /** What its addresses start with on this host: '' or '/shop'. */
  base: string;
  /** The address within the site: '/about'. */
  path: string;
  /** Set when the site has a domain and was asked for by prefix on another site's: where it really lives. */
  redirect?: string;
}

/** A Host header as a domain: lowercase, no port, no trailing dot. */
export function hostName(host: string | null | undefined): string {
  return (host ?? '').trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
}

/** The prefix a site answers to on a host that is no site's domain. */
export function devPrefix(site: SiteInfo): string | null {
  return site.isDefault ? null : (site.pathPrefix ?? site.key);
}

/**
 * What a site's addresses start with on a host: '' on its own domain (and for
 * the default site), its prefix elsewhere. In `preview` (draft mode) a site
 * with a domain is shown under its prefix on whichever host the admin is
 * open at, because draft mode's cookie belongs to that host.
 */
export function siteBase(sites: readonly SiteInfo[], site: SiteInfo, host: string | null | undefined, options: { preview?: boolean } = {}): string {
  const name = hostName(host);
  if (site.isDefault || site.domains.includes(name)) return '';
  const known = !options.preview && sites.some((candidate) => candidate.domains.includes(name));
  const prefix = known ? site.pathPrefix : devPrefix(site);
  return prefix ? `/${prefix}` : '';
}

/**
 * Where a site's home is, as a link from this host: its primary domain when
 * it has one (and this host is a real address, not localhost or a preview
 * deployment), else its place on this host.
 */
export function siteAddress(sites: readonly SiteInfo[], site: SiteInfo, host: string | null | undefined): string {
  const name = hostName(host);
  const known = sites.some((candidate) => candidate.domains.includes(name));
  if (known && site.primaryDomain && !site.domains.includes(name)) return `https://${site.primaryDomain}/`;
  if (site.isDefault && known && !site.domains.includes(name)) {
    // The default site, from another site's domain: its own domain when it has one.
    return site.primaryDomain ? `https://${site.primaryDomain}/` : '/';
  }
  return siteBase(sites, site, host) || '/';
}

/**
 * The site a request is for. Null when there's nothing to serve it: no
 * default site, and neither the host nor the path names one.
 */
export function matchSite(sites: readonly SiteInfo[], host: string | null | undefined, pathname: string, options: { preview?: boolean } = {}): SiteMatch | null {
  const name = hostName(host);
  const path = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const byHost = sites.find((site) => site.domains.includes(name));
  const first = path.split('/')[1] ?? '';
  const rest = path.slice(first.length + 1) || '/';
  // In preview, every other site answers to its prefix on this host (see siteBase).
  const previewed = options.preview && first ? sites.find((site) => !site.isDefault && site !== byHost && devPrefix(site) === first) : undefined;
  if (previewed) return { site: previewed, base: `/${first}`, path: rest };
  // A site's own domain serves only that site.
  if (byHost && !byHost.isDefault) return { site: byHost, base: '', path };

  if (first) {
    const byPrefix = sites.find((site) => !site.isDefault && (byHost ? site.pathPrefix : devPrefix(site)) === first);
    if (byPrefix) {
      // On a real address, a site with a domain lives there, not under a prefix.
      if (byHost && byPrefix.primaryDomain) return { site: byPrefix, base: '', path: rest, redirect: `https://${byPrefix.primaryDomain}${rest}` };
      return { site: byPrefix, base: `/${first}`, path: rest };
    }
  }
  const fallback = byHost ?? sites.find((site) => site.isDefault);
  return fallback ? { site: fallback, base: '', path } : null;
}

/** What a prefix can be: a site's key or path prefix (cera_sites checks the same). */
const PREFIX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/**
 * The base as one segment of an address, for the proxy's rewrite
 * (`/sites/<key>/<segment>/…`): the prefix without its slash ('/shop' →
 * 'shop'), or `_` for none (the site's own domain). The site's pages read it
 * from their route's params, so they don't need the request's host and can be
 * served from the cache.
 */
export function baseSegment(base: string): string {
  return base ? base.replace(/^\//, '') : '_';
}

/** The base a segment from baseSegment stands for ('shop' → '/shop', '_' → ''), or null when it isn't one. */
export function baseOfSegment(segment: string | undefined): string | null {
  if (segment === '_') return '';
  return segment && PREFIX.test(segment) ? `/${segment}` : null;
}

/** A site-relative address (`/about`) under the site's base (`/shop/about`). Other addresses are returned as they are. */
export function withBase(base: string | undefined, url: string): string {
  if (!base || !url.startsWith('/') || url.startsWith('//')) return url;
  return url === '/' ? base : `${base}${url}`;
}

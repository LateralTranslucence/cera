/**
 * Cera's proxy. It keeps admin sessions fresh: Supabase access tokens expire
 * after an hour, and only the proxy (or a Route Handler) can write the
 * refreshed cookies. The site's proxy.ts:
 *
 *   export { ceraProxy as proxy } from '@lateraltranslucence/cera/next/proxy';
 *   export const config = { matcher: ['/admin/:path*'] };
 *
 * (`config` stays in the site's file: Next reads it without running it.)
 *
 * In an install with several sites it also sends each request to its site:
 * by the request's domain, or by a path prefix (../sites.ts). A site other
 * than the default one is served from its own folder, `app/sites/<key>/`,
 * so `shop.example.com/about` and `example.com/shop/about` both show
 * `app/sites/shop/[base]/[[...path]]` with the path `about`. `base` says
 * what the site's links start with there: `_` on its own domain, `shop`
 * under its prefix (sites.ts's baseSegment). The rewrite is
 * `/sites/shop/_/about` or `/sites/shop/shop/about`, so each is cached on
 * its own. For that, the proxy must see the sites' pages too:
 *
 *   export const config = { matcher: ['/admin/:path*', '/((?!api/|_next/|.*\\..*).*)'] };
 *
 * The sites and their domains come from the database, read with the secret
 * key and kept for half a minute, so a new domain needs no deploy.
 */
import { createServerClient } from '@supabase/ssr';
import { NextResponse, type NextRequest } from 'next/server';
import { baseSegment, matchSite, type SiteInfo } from '../sites.ts';
import { listSites } from '../supabase/sites.ts';
import { serviceClientFromEnv } from './env.ts';

export interface CeraProxyOptions {
  /** The sites as the database has them. Default: read with the secret-key client (SUPABASE_SECRET_KEY). */
  sites?: () => Promise<SiteInfo[]>;
  /** How long the sites are kept, in seconds. Default 30. */
  keepSeconds?: number;
  /** The admin's address. Default `/admin`. */
  basePath?: string;
}

/** Addresses that are never a site's pages, whichever host they're asked on. */
const OWN = ['/api', '/_next'];
const under = (pathname: string, prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);

async function refreshSession(request: NextRequest): Promise<NextResponse> {
  let response = NextResponse.next({ request });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  // Without the project's settings there's no session to refresh; the admin says what's missing.
  if (!url || !key) return response;
  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (list) => {
        for (const { name, value } of list) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of list) response.cookies.set(name, value, options);
      },
    },
  });
  await supabase.auth.getUser();
  return response;
}

export function createCeraProxy(options: CeraProxyOptions = {}) {
  const basePath = options.basePath ?? '/admin';
  const keep = (options.keepSeconds ?? 30) * 1000;
  const read = options.sites ?? (() => listSites(serviceClientFromEnv()));
  let kept: { sites: SiteInfo[]; at: number } | undefined;
  let reading: Promise<SiteInfo[]> | undefined;

  /** The sites, read again when they're stale. If the read fails, the last ones known; with none known, no sites. */
  async function sites(): Promise<SiteInfo[]> {
    if (kept && Date.now() - kept.at < keep) return kept.sites;
    reading ??= read()
      .then((list) => {
        kept = { sites: list, at: Date.now() };
        return list;
      })
      .catch((error: unknown) => {
        console.warn(`cera: the proxy couldn't read the sites: ${error instanceof Error ? error.message : String(error)}`);
        // Not asked again for every request while the database is away.
        if (kept) kept.at = Date.now();
        return kept?.sites ?? [];
      })
      .finally(() => {
        reading = undefined;
      });
    return reading;
  }

  return async function proxy(request: NextRequest): Promise<NextResponse> {
    const { pathname } = request.nextUrl;
    if (under(pathname, basePath)) return refreshSession(request);
    if (OWN.some((prefix) => under(pathname, prefix))) return NextResponse.next({ request });

    const list = await sites();
    // One site, with no domains: nothing to match.
    if (list.length <= 1 && list.every((site) => site.domains.length === 0)) return NextResponse.next({ request });

    const to = (path: string) => {
      const url = request.nextUrl.clone();
      url.pathname = path;
      return url;
    };
    // The folders sites are served from aren't addresses of their own.
    if (under(pathname, '/sites')) return NextResponse.rewrite(to('/_cera/not-found'), { request });

    // Draft mode's cookie: the admin's preview shows any site under its prefix on this host. Next checks the cookie's value itself.
    const preview = request.cookies.has('__prerender_bypass');
    const match = matchSite(list, request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host, pathname, { preview });
    if (!match || match.site.isDefault) return NextResponse.next({ request });
    if (match.redirect) return NextResponse.redirect(`${match.redirect}${request.nextUrl.search}`, 308);
    // The base goes in the address too, so the site's pages know what their links start with without reading the host (and can be cached).
    return NextResponse.rewrite(to(`/sites/${match.site.key}/${baseSegment(match.base)}${match.path === '/' ? '' : match.path}`), { request });
  };
}

/** The proxy with its defaults: what a site's proxy.ts exports. */
export const ceraProxy = createCeraProxy();

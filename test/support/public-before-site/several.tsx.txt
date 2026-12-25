import 'server-only';
/**
 * A site's public side: its pages, menus, links and preview banner, from a
 * Cera that knows only that site and has no admin. Each site's site.tsx
 * makes its own with publicSite, and its layout, page and views import that,
 * never cera/server.tsx.
 *
 * Why: Next sends the browser every client component a route's server
 * modules import, drawn or not. cera/server.tsx hands createCera each site's
 * admin (admin-client.tsx, which brings the page editor: over half a
 * megabyte), so a page that imported it would send its visitors every site's
 * admin, and with several sites every site's views. A dynamic import()
 * doesn't help: Next counts those too.
 *
 * This Cera reads the same rows, under the same cache keys and tags, as
 * cera/server.tsx's, so publishing in the admin drops the pages kept here.
 * Signing in, the admin's screens and actions, and Cera's route handlers
 * stay with cera/server.tsx; the `Client` this one is given is never drawn.
 * If cera/server.tsx gives createCera options that change what a page shows
 * or where it posts (`publicClient`, `apiPath`), give them here too.
 */
import { createCera, type Cera, type CeraSite } from '@lateraltranslucence/cera/next';

// The admin's screens are cera/server.tsx's; this Cera draws none.
const NoAdmin = () => null;

/** The site's SitePage, siteMetadata, staticParams, loadMenu, href, PreviewBanner and the rest: what `cera.site(key)` gives in cera/server.tsx. */
export function publicSite(site: CeraSite): Cera {
  // Several sites: made as cera/server.tsx's Cera is, from a list of sites (here only this one).
  return createCera({ sites: [site], Client: NoAdmin }).site(site.key);
}

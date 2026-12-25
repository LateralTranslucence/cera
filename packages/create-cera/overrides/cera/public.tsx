import 'server-only';
/**
 * A site's public side: its pages, menus, links and preview banner, with no
 * admin. Each site's site.tsx makes its own with publicSite, and its layout,
 * page and views import that, never cera/server.tsx.
 *
 * Why: Next sends the browser every client component a route's server
 * modules import, drawn or not. cera/server.tsx hands createCera each site's
 * admin (admin-client.tsx, which brings the page editor: over half a
 * megabyte), and createCera brings the admin's screens, so a page that
 * imported it would send its visitors the admin, and with several sites
 * every site's admin and views. A dynamic import() doesn't help: Next
 * counts those too. createSite (cera/next/site) imports none of the admin,
 * and a site's files take the rest of what they use from Cera there too
 * (defineSite, NavMenu, Panels), not from cera/next, which has createCera.
 *
 * It reads the same rows, under the same cache keys and tags, as
 * cera/server.tsx's Cera, so publishing in the admin drops the pages kept
 * here. Signing in, the admin's screens and actions, and Cera's route
 * handlers stay with cera/server.tsx. If cera/server.tsx gives createCera
 * options that change what a page shows or where it posts (`publicClient`,
 * `apiPath`), give them here too, in createSite's second argument.
 */
import { createSite, type PublicSite, type SiteDefinition } from '@lateraltranslucence/cera/next/site';

/** The site's SitePage, siteMetadata, staticParams, loadMenu, href, PreviewBanner and the rest: what `cera.site(key)` gives in cera/server.tsx, without the admin. */
export function publicSite(site: SiteDefinition): PublicSite {
  // One site: without its key, as cera/server.tsx's Cera is made without `sites`. `npm run add-site` changes this when it lists the sites there.
  return createSite({ contentTypes: site.contentTypes, views: site.views });
}

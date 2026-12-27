import 'server-only';
/**
 * The main site, the one this install started with: its key is `default`.
 * This is what Cera is told about it (cera/server.tsx lists the sites): its
 * content types and the view each routed type is drawn with (`views`; Cera's
 * own page types have theirs). Its admin's browser side is the install's
 * (admin-client.tsx, which cera/server.tsx hands to createCera). Everything
 * the site is made of is in this folder.
 */
import { defineSite } from '@lateraltranslucence/cera/next/site';
import { publicSite } from '@/cera/public.tsx';
import { LandingPageView } from './components/LandingPageView.tsx';
import { contentTypes } from './content-types/index.ts';
import { siteSettings } from './settings.ts';

export const defaultSite = defineSite({
  key: 'default',
  contentTypes,
  settings: siteSettings,
  // Simple pages use Cera's view; landing pages this site's, for their CSS class.
  views: { landing_page: LandingPageView },
});

/**
 * The site's pages, menus, links and preview banner, for its layout, page
 * and views (cera/public.tsx): not cera/server.tsx, which would send the
 * admin, page editor and all, to its visitors. A view that uses it should do
 * so when a page is drawn, not when it loads: this file imports the views.
 */
export const site = publicSite(defaultSite);

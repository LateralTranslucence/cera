import 'server-only';
/**
 * This site, the one the install started with: its key is `default`. This
 * is what Cera is told about it (cera/server.tsx): its content types and the
 * view each routed type is drawn with (`views`; Cera's own page types have
 * theirs). `screens` and `items` here would add admin screens and sidebar
 * entries of its own. Everything the site is made of is in this folder.
 */
import { defineSite } from '@lateraltranslucence/cera/next/site';
import { publicSite } from '@/cera/public.tsx';
import { contentTypes } from './content-types/index.ts';
import { siteSettings } from './settings.ts';

export const defaultSite = defineSite({
  key: 'default',
  contentTypes,
  settings: siteSettings,
  // Your own types' views, by type name, e.g. { case_study: CaseStudyView } (from ./components/).
  views: {},
});

/**
 * The site's pages, menus, links and preview banner, for its layout, page
 * and views (cera/public.tsx): not cera/server.tsx, which would send the
 * admin, page editor and all, to its visitors. A view that uses it should do
 * so when a page is drawn, not when it loads: this file imports the views.
 */
export const site = publicSite(defaultSite);

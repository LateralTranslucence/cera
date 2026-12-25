import 'server-only';
/**
 * The Handbook site. This is what Cera is told about it (cera/server.tsx
 * lists the sites, and adds its admin's browser side, admin-client.tsx):
 * its content types and the view each routed type is drawn with (`views`;
 * Cera's own page types have theirs). Everything the site is made of is in
 * this folder.
 */
import { defineSite } from '@lateraltranslucence/cera/next/site';
import { publicSite } from '@/cera/public.tsx';
import { handbookTypes } from './content-types.ts';

export const handbookSite = defineSite({ key: 'handbook', contentTypes: handbookTypes });

/**
 * The site's pages, menus, links and preview banner, for its layout, page
 * and views (cera/public.tsx): not cera/server.tsx, which would send every
 * site's admin to its visitors. A view that uses it should do so when a
 * page is drawn, not when it loads: this file imports the views.
 */
export const handbook = publicSite(handbookSite);

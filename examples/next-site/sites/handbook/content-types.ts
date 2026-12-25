/**
 * The Handbook site's content types, in its admin sidebar's order. They are
 * this site's own: change them without touching the other sites'. One with
 * a `route` also needs a view (`views` in site.tsx).
 */
import { extendContentType } from '@lateraltranslucence/cera';
import { menuType } from '@lateraltranslucence/cera/menus';
import { landingPage as ceraLandingPage, simplePage } from '@lateraltranslucence/cera/pages';
import { cta } from '@lateraltranslucence/cera/panels/cta';
import { text } from '@lateraltranslucence/cera/panels/text';
import { textMedia } from '@lateraltranslucence/cera/panels/text-media';

/**
 * Landing pages with the panels this site offers. Each one's client code
 * goes to every page of the site, so list only those it uses. Cera's others
 * are each at @lateraltranslucence/cera/panels/<name>: accordion, blocks,
 * decision-tree, featured-media, featured-post, form, gallery, posts,
 * quotes, search, stats, tabs. The site's own go here too.
 */
export const landingPage = extendContentType(ceraLandingPage, { panels: [text, textMedia, cta] });

export const handbookTypes = [landingPage, simplePage, menuType] as const;

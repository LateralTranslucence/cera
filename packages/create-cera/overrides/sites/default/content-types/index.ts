/** The site's content types. Its site.tsx and the admin's browser side (admin-client.tsx) read from here. */
import { formType } from '@lateraltranslucence/cera/forms';
import { iconType } from '@lateraltranslucence/cera/icons';
import { menuType } from '@lateraltranslucence/cera/menus';
import { adminPage, simplePage } from '@lateraltranslucence/cera/pages';
import { landingPage } from './landing-page.ts';

export { adminPage, formType, iconType, landingPage, menuType, simplePage };

/**
 * Every content type, in the admin sidebar's order. Adding one here adds it
 * to the admin; one with a `route` also needs a view (`views` in
 * ../site.tsx). Your own types go in this folder, one file each
 * (defineContentType), and their views in ../components/.
 *
 * Landing pages, simple pages and admin pages are Cera's (cera/pages), with
 * Cera's views and Team screen. Landing pages are extended in
 * ./landing-page.ts with the panels the site offers. To add fields to
 * another, extend it in a file of your own and list that here instead:
 *
 *   export const simplePage = extendContentType(ceraSimplePage, { boxes: { content: { subtitle: field.text() } } });
 *
 * Landing pages and simple pages both live at /[slug] (one address scope).
 * Forms show on them through the Form panel; icons through field.icon()
 * fields. Menus show in the site's header and footer
 * (../layout.tsx, with cera.loadMenu), by their IDs: main and footer.
 */
export const contentTypes = [landingPage, simplePage, formType, iconType, menuType, adminPage] as const;

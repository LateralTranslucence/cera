/** The site's Cera content types. The admin and the routes read from here. */
import { formType } from '@lateraltranslucence/cera/forms';
import { iconType } from '@lateraltranslucence/cera/icons';
import { menuType } from '@lateraltranslucence/cera/menus';
import { adminPage, landingPage, simplePage } from '@lateraltranslucence/cera/pages';

export { adminPage, formType, iconType, landingPage, menuType, simplePage };

/**
 * Every content type, in the admin sidebar's order. Adding one here adds it
 * to the admin; one with a `route` also needs a view (`views` in
 * cera/server.tsx). Your own types go in cera/content-types/, one file each
 * (defineContentType), and their views in components/.
 *
 * Landing pages, simple pages and admin pages are Cera's (cera/pages), with
 * Cera's views and Team screen. To add fields to one, extend it in a file of
 * your own and list that here instead:
 *
 *   export const landingPage = extendContentType(ceraLandingPage, { boxes: { admin: { css: field.text() } } });
 *
 * Landing pages and simple pages both live at /[slug] (one address scope).
 * Forms show on them through the Form panel; icons through field.icon()
 * fields. Menus show in the site's header and footer
 * (app/(site)/layout.tsx, with cera.loadMenu), by their IDs: main and footer.
 */
export const contentTypes = [landingPage, simplePage, formType, iconType, menuType, adminPage] as const;

/** The colors editors pick a panel background from. */
export const backgroundColors = [
  { label: 'White', value: '#FFFFFF' },
  { label: 'Espresso', value: '#2b2118' },
  { label: 'Slate', value: '#1d2a3a' },
  { label: 'Rust', value: '#5b3412' },
];

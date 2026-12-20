/** The main site's content types. Its site.tsx and the admin's browser side (admin-client.tsx) read from here. */
import { extendContentType } from '@lateraltranslucence/cera';
import { formType as baseFormType } from '@lateraltranslucence/cera/forms';
import { iconType } from '@lateraltranslucence/cera/icons';
import { menuType } from '@lateraltranslucence/cera/menus';
import { adminPage, simplePage } from '@lateraltranslucence/cera/pages';
import { landingPage } from './landing-page.ts';

/** Forms, edited by admins only, as in the theme (restrict_users). Editors still read submissions. */
const formType = extendContentType(baseFormType, { editRoles: ['admin'] });

export { adminPage, formType, iconType, landingPage, menuType, simplePage };
/**
 * Every content type, in the admin sidebar's order. Adding one here adds it
 * to the admin; one with a `route` also needs a view (`views` in ../site.tsx).
 *
 * Landing pages and simple pages have pages of their own, both at /[slug]
 * (one address scope). Forms show on them through the Form panel; icons
 * through field.icon() fields. Menus show in the site's header and footer
 * (../layout.tsx, with cera.loadMenu), by their IDs: main and footer.
 */
export const contentTypes = [landingPage, simplePage, formType, iconType, menuType, adminPage] as const;

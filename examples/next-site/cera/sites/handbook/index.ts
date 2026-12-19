/**
 * The Handbook site's content types, in its admin sidebar's order. They are
 * this site's own: change them without touching the other sites'. One with
 * a `route` also needs a view (`views` in its defineSite, cera/server.tsx).
 */
import { menuType } from '@lateraltranslucence/cera/menus';
import { landingPage, simplePage } from '@lateraltranslucence/cera/pages';

export const handbookTypes = [landingPage, simplePage, menuType] as const;

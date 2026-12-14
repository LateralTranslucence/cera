import 'server-only';
/**
 * The site's pages, menus and admin, and Cera's route handlers, built from
 * this site's content types (cera/index.ts) and settings. A type added to
 * `contentTypes` gets its sidebar entry, list, new and edit screens from its
 * definition; one with a `route` also needs a view, in `views` (Cera's own
 * page types have theirs). The screens
 * and page loading live in the package, so updating Cera updates them.
 *
 * The files in app/ that put it on the site:
 * - app/(site)/[[...path]]/page.tsx: every page (cera.SitePage), by its type's view;
 * - app/(site)/layout.tsx: the site's frame, with its menus (cera.loadMenu) and the preview banner;
 * - app/admin/[[...path]]/page.tsx: every admin screen (cera.Page), each site's under its key;
 * - app/admin/layout.tsx: the admin's fonts and CSS;
 * - app/api/cera/[...path]/route.ts: forms, search, preview, cleanup, the CSV export, signing out (cera.routes).
 *
 * This install has two sites: the main one (`default`, in app/(site)/) and
 * the Handbook (cera/sites/handbook/ and app/sites/handbook/, served at
 * /handbook), which `npm run add-site -- handbook` made. Each has its own
 * content types and its own admin (/admin/default, /admin/handbook).
 *
 * Supabase's address and keys come from the environment (.env.example).
 * Admin pages (cera/pages) get Cera's Team screen; `screens` and `items`
 * would add this site's own.
 */
import { createCera, defineSite } from '@lateraltranslucence/cera/next';
import { smtpMail } from '@lateraltranslucence/cera/smtp';
import { LandingPageView } from '../components/LandingPageView.tsx';
import { CeraAdminClient } from './admin-client.tsx';
import { contentTypes } from './index.ts';
import { HandbookAdminClient } from './sites/handbook/admin-client.tsx';
import { handbookTypes } from './sites/handbook/index.ts';

export const cera = createCera({
  // Each site has its own content types, views and folder in app/ (app/sites/<key>/); the default site's is app/(site)/.
  sites: [
    // Simple pages use Cera's view; landing pages this site's, for their CSS class.
    defineSite({ key: 'default', contentTypes, views: { landing_page: LandingPageView } }),
    defineSite({ key: 'handbook', contentTypes: handbookTypes, Client: HandbookAdminClient }),
  ],
  Client: CeraAdminClient,
  // Forms' alerts and confirmations (their private Email box) and approval notices, by SMTP (SMTP_URL).
  mail: smtpMail(),
});

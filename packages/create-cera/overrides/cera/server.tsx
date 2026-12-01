import 'server-only';
/**
 * The site's pages, menus and admin, and Cera's route handlers, built from
 * this site's content types (cera/index.ts) and settings. A type added to
 * `contentTypes` gets its sidebar entry, list, new and edit screens from its
 * definition; one with a `route` also needs a view, in `views` (Cera's own
 * page types have theirs). The screens and page loading live in the
 * package, so updating Cera updates them.
 *
 * The files in app/ that put it on the site:
 * - app/(site)/[[...path]]/page.tsx: every page (cera.SitePage), by its type's view;
 * - app/(site)/layout.tsx: the site's frame, with its menus (cera.loadMenu) and the preview banner;
 * - app/admin/[[...path]]/page.tsx: every admin screen (cera.Page);
 * - app/admin/layout.tsx: the admin's fonts and CSS;
 * - app/api/cera/[...path]/route.ts: forms, search, preview, cleanup, the CSV export, signing out (cera.routes).
 *
 * Supabase's address and keys come from the environment (.env.example).
 * `screens` and `items` add admin screens and sidebar entries of your own.
 */
import { createCera } from '@lateraltranslucence/cera/next';
import { smtpMail } from '@lateraltranslucence/cera/smtp';
import { CeraAdminClient } from './admin-client.tsx';
import { contentTypes } from './index.ts';

export const cera = createCera({
  contentTypes,
  // Your own types' views, by type name, e.g. { case_study: CaseStudyView }.
  views: {},
  Client: CeraAdminClient,
  // Forms' alerts and confirmations (their private Email box) and approval notices, by SMTP (SMTP_URL).
  mail: smtpMail(),
});

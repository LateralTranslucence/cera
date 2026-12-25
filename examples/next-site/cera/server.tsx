import 'server-only';
/**
 * This install's sites, their admin, and Cera's route handlers.
 *
 * Each site is a folder in sites/, like a theme: its content types, views,
 * components, styles and static files, with a site.tsx that defines it for
 * Cera. This file only lists them. The screens and page loading live in the
 * package, so updating Cera updates them.
 *
 * Next only serves routes from app/, so app/ holds one-line files that hand
 * each route to its site's folder:
 * - app/(site)/: the main site's layout and pages (sites/default/);
 * - app/sites/<key>/: the same for each other site (sites/<key>/), reached through the proxy;
 * - app/admin/: every admin screen (cera.Page), each site's under its key, with the admin's fonts and CSS;
 * - app/api/cera/[...path]/route.ts: forms, search, preview, cleanup, the CSV export, signing out (cera.routes).
 *
 * Only those last two, and the server action (cera/actions.ts), import this
 * file. It lists each site's admin (admin-client.tsx, with the page editor)
 * and every site's views, and Next sends the browser every client component
 * a route imports, drawn or not: a site's layout and page use their own
 * site's public side instead (its site.tsx, made by cera/public.tsx).
 *
 * This install has two sites: the main one (`default`, sites/default/) and
 * the Handbook (sites/handbook/, served at /handbook), which
 * `npm run add-site -- handbook` made. Each has its own content types and
 * its own admin (/admin/default, /admin/handbook).
 *
 * Supabase's address and keys come from the environment (.env.example).
 * Admin pages (cera/pages) get Cera's Team screen; `screens` and `items` in
 * a site's site.tsx would add its own.
 */
import { createCera } from '@lateraltranslucence/cera/next';
import { smtpMail } from '@lateraltranslucence/cera/smtp';
import { CeraAdminClient } from '@/sites/default/admin-client.tsx';
import { defaultSite } from '@/sites/default/site.tsx';
import { handbookSite } from '@/sites/handbook/site.tsx';
import { HandbookAdminClient } from '@/sites/handbook/admin-client.tsx';

export const cera = createCera({
  // Each site is a folder in sites/, like a theme: its content types, views, components, styles and static files. Its site.tsx says what it is.
  sites: [
    defaultSite,
    { ...handbookSite, Client: HandbookAdminClient },
  ],
  // The admin's browser side where no one site is in view (the main site's, and the Network screens').
  Client: CeraAdminClient,
  // Forms' alerts and confirmations (their private Email box) and approval notices, by SMTP (SMTP_URL).
  mail: smtpMail(),
});

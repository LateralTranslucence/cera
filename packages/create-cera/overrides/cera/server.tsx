import 'server-only';
/**
 * This install's site, its admin, and Cera's route handlers.
 *
 * A site is a folder in sites/, like a theme: its content types, views,
 * components, styles and static files, with a site.tsx that defines it for
 * Cera. This install has one, sites/default/; `npm run add-site -- shop`
 * adds another (sites/shop/) and lists both here. The screens and page
 * loading live in the package, so updating Cera updates them.
 *
 * Next only serves routes from app/, so app/ holds one-line files that hand
 * each route to its site's folder:
 * - app/(site)/: the site's layout and pages (sites/default/);
 * - app/sites/<key>/: the same for each site added later (sites/<key>/), reached through the proxy;
 * - app/admin/: every admin screen (cera.Page), with the admin's fonts and CSS;
 * - app/api/cera/[...path]/route.ts: forms, search, preview, cleanup, the CSV export, signing out (cera.routes).
 *
 * Supabase's address and keys come from the environment (.env.example).
 */
import { createCera } from '@lateraltranslucence/cera/next';
import { smtpMail } from '@lateraltranslucence/cera/smtp';
import { CeraAdminClient } from '@/sites/default/admin-client.tsx';
import { defaultSite } from '@/sites/default/site.tsx';

export const cera = createCera({
  // One site so far, so what its site.tsx says is handed over as it is. `npm run add-site` makes this a list of sites.
  contentTypes: defaultSite.contentTypes,
  views: defaultSite.views,
  settings: defaultSite.settings,
  // The admin's browser side (with several sites: where no one site is in view).
  Client: CeraAdminClient,
  // Forms' alerts and confirmations (their private Email box) and approval notices, by SMTP (SMTP_URL).
  mail: smtpMail(),
});

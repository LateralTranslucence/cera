import 'server-only';
/**
 * The site's pages, menus and admin, and Cera's route handlers, built from
 * this site's content types (cera/index.ts) and settings. A type added to
 * `contentTypes` gets its sidebar entry, list, new and edit screens from its
 * definition; one with a `route` also needs a view, in `views`. The screens
 * and page loading live in the package, so updating Cera updates them.
 *
 * The files in app/ that put it on the site:
 * - app/(site)/[[...path]]/page.tsx: every page (cera.SitePage), by its type's view;
 * - app/(site)/layout.tsx: the site's frame, with its menus (cera.loadMenu) and the preview banner;
 * - app/admin/[[...path]]/page.tsx: every admin screen (cera.Page);
 * - app/admin/layout.tsx: the admin's fonts and CSS;
 * - app/api/cera/[...path]/route.ts: forms, search, preview, cleanup, the CSV export, signing out (cera.routes).
 *
 * Supabase's address and keys come from the environment (.env.example).
 * `screens` and `items` add this site's own: admin pages to read, under Team.
 */
import { createCera } from '@lateraltranslucence/cera/next';
import type { IconName } from '@lateraltranslucence/cera/admin';
import { smtpMail } from '@lateraltranslucence/cera/smtp';
import { LandingPageView } from '../components/LandingPageView.tsx';
import { SimplePageView } from '../components/SimplePageView.tsx';
import { readableAdminPages } from '../lib/admin-pages.ts';
import { CeraAdminClient } from './admin-client.tsx';
import { contentTypes } from './index.ts';
import { TeamScreen } from './team.tsx';

export const cera = createCera({
  contentTypes,
  // Which component shows each routed type's pages.
  views: {
    landing_page: LandingPageView,
    simple_page: SimplePageView,
  },
  Client: CeraAdminClient,
  // Forms' alerts and confirmations (their private Email box) and approval notices, by SMTP (SMTP_URL).
  mail: smtpMail(),
  screens: {
    team: { title: 'Team', render: (props) => <TeamScreen {...props} /> },
  },
  // Admin pages, to read (theme: DO_Admin_Pages adds them to wp-admin's menu).
  items: async (staff) =>
    (await readableAdminPages(staff))
      .filter((page) => page.boxes.settings.showInMenu)
      .map((page) => ({ key: `team:${page.slug}`, section: 'Team', label: page.title, href: `/admin/team/${page.slug}`, icon: page.boxes.settings.menuIcon as IconName })),
});

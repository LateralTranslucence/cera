/**
 * cera/pages — Cera's own page types, ready to list in a site's
 * `contentTypes`:
 *
 *   landingPage  a hero, then panels, at /[slug] (the page called "home" at /): the admin's Pages
 *   simplePage   image, description and content, no panels, also at /[slug]
 *   adminPage    pages for the team, read in the admin under Team, never on the site
 *
 * createCera shows the first two with Cera's own views (cera/pages/views)
 * and adds the Team screen when the site has admin pages. A site changes one
 * with extendContentType (more fields, other settings), gives it a view of
 * its own in createCera's `views`, or copies its file into the site to own it.
 *
 * These are the data's shape: a later Cera only adds to their fields, and
 * anything else ships with a migration.
 */
export { landingPage, type LandingPageType } from './landing-page.ts';
export { simplePage } from './simple-page.ts';
export { adminPage, ADMIN_PAGE_ICONS } from './admin-page.ts';

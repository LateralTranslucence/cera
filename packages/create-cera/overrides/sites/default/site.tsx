import 'server-only';
/**
 * This site, the one the install started with: its key is `default`. This
 * is what Cera is told about it (cera/server.tsx): its content types and the
 * view each routed type is drawn with (`views`; Cera's own page types have
 * theirs). `screens` and `items` here would add admin screens and sidebar
 * entries of its own. Everything the site is made of is in this folder.
 */
import { defineSite } from '@lateraltranslucence/cera/next';
import { contentTypes } from './content-types/index.ts';

export const defaultSite = defineSite({
  key: 'default',
  contentTypes,
  // Your own types' views, by type name, e.g. { case_study: CaseStudyView } (from ./components/).
  views: {},
});

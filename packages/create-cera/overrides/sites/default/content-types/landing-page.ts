// The site's landing pages: Cera's (cera/pages: a hero, then panels, at
// /[slug]), with the panels the site offers. Cera's landing page lists none:
// a site names each one it uses, from its own entry.
//
// Every core panel is here to start with: the seed's /panels page shows one
// of each. Each one's client code goes to every page of the site, used or
// not, so delete the lines of those the site won't use (pages that have one
// keep it in the database; it just isn't shown, and the server logs a
// warning). Your own panels go in the list too (definePanel, under names
// without the `cera/` prefix). To add fields, give extendContentType `boxes`:
// { admin: { css: field.text() } }.
import { extendContentType } from '@lateraltranslucence/cera';
import { landingPage as ceraLandingPage } from '@lateraltranslucence/cera/pages';
import { accordion } from '@lateraltranslucence/cera/panels/accordion';
import { blocks } from '@lateraltranslucence/cera/panels/blocks';
import { cta } from '@lateraltranslucence/cera/panels/cta';
import { decisionTree } from '@lateraltranslucence/cera/panels/decision-tree';
import { featuredMedia } from '@lateraltranslucence/cera/panels/featured-media';
import { featuredPost } from '@lateraltranslucence/cera/panels/featured-post';
import { formPanel } from '@lateraltranslucence/cera/panels/form';
import { gallery } from '@lateraltranslucence/cera/panels/gallery';
import { posts } from '@lateraltranslucence/cera/panels/posts';
import { quotes } from '@lateraltranslucence/cera/panels/quotes';
import { search } from '@lateraltranslucence/cera/panels/search';
import { stats } from '@lateraltranslucence/cera/panels/stats';
import { tabs } from '@lateraltranslucence/cera/panels/tabs';
import { text } from '@lateraltranslucence/cera/panels/text';
import { textMedia } from '@lateraltranslucence/cera/panels/text-media';

export const landingPage = extendContentType(ceraLandingPage, {
  // In the order the admin lists them.
  panels: [accordion, blocks, cta, decisionTree, featuredMedia, featuredPost, formPanel, gallery, posts, quotes, search, stats, tabs, text, textMedia],
});

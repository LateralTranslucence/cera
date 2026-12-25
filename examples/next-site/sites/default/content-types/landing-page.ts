// The Developers Only site's landing page: Cera's (cera/pages, ported from
// the theme's DO_Landing_Page, class-landing-page.php) with that site's own
// admin settings added back:
//   - CSS: a class on the page's <main> (../components/LandingPageView.tsx);
//   - Landing Page Type: "Form" pages (theme: a template for form pages);
//   - Schema: the page's schema.org type (theme: settings()['schema']);
//   - Breadcrumbs: each page's own trail, after the type's (none).
// And every core panel (its /panels page shows one of each), each from its
// own entry: a site lists only the ones it uses, since each one's client
// code goes to every page of the site.
import { extendContentType, field } from '@lateraltranslucence/cera';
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

  boxes: {
    admin: {
      css: field.text(),
      pageType: field.select({ label: 'Landing Page Type', options: { 'landing-page': 'Landing Page', form: 'Form' }, default: 'landing-page' }),
      schemaType: field.select({
        label: 'Schema',
        options: { WebPage: 'WebPage (default)', AboutPage: 'AboutPage', ContactPage: 'ContactPage', SearchResultsPage: 'SearchResultsPage' },
        default: 'WebPage',
      }),
      breadcrumbs: field.repeater({ itemTitle: 'text', fields: { text: field.text(), url: field.url() } }),
    },
  },

  jsonLd: (page) => ({
    '@type': page.boxes.admin.schemaType,
    headline: page.title,
    description: page.boxes.seo.description,
  }),

  pageBreadcrumbs: (page) => page.boxes.admin.breadcrumbs.map((crumb) => ({ text: crumb.text ?? '', url: crumb.url ?? '' })),
});

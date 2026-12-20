// The Developers Only site's landing page: Cera's (cera/pages, ported from
// the theme's DO_Landing_Page, class-landing-page.php) with that site's own
// admin settings added back:
//   - CSS: a class on the page's <main> (../components/LandingPageView.tsx);
//   - Landing Page Type: "Form" pages (theme: a template for form pages);
//   - Schema: the page's schema.org type (theme: settings()['schema']);
//   - Breadcrumbs: each page's own trail, after the type's (none).
import { extendContentType, field } from '@lateraltranslucence/cera';
import { landingPage as ceraLandingPage } from '@lateraltranslucence/cera/pages';

export const landingPage = extendContentType(ceraLandingPage, {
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

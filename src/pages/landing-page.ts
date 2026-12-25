// Cera's landing page: a hero, then panels, at /[slug] (the page called
// "home" at /). Ported from the Developers Only theme's DO_Landing_Page
// (class-landing-page.php), without that site's own settings (a page type,
// a schema type picker, a CSS class, per-page breadcrumbs): a site adds
// fields like those with extendContentType.
//
// It lists no panels: a site gives it the ones it uses, Cera's (each from
// its own entry, cera/panels/<name>) and its own:
//
//   export const landingPage = extendContentType(ceraLandingPage, { panels: [text, textMedia, accordion, pricingTable] });
//
// Next sends a route's visitors the client code of every panel the route's
// server modules import, rendered or not, and the site's pages import its
// content types. With every core panel here, each visitor of every site got
// all of them, even a site that doesn't use landing pages (Cera's public
// side imports this file for its view).
import { defineContentType } from '../content-type.ts';
import { field } from '../fields.ts';
import { plainText } from '../text.ts';

export const landingPage = defineContentType({
  name: 'landing_page',
  label: 'Landing Page',
  route: '/[slug]', // theme: rewrite rule '[^/]+/?$' with no post type slug
  url: (page) => (page.slug === 'home' ? '/' : `/${page.slug}`), // the home page lives at /

  boxes: {
    hero: {
      title: field.text(),
      background: field.background(),
      copy: field.html(),
      ctas: field.ctas({ label: 'CTA' }),
    },
    seo: {
      title: field.text({ label: 'SEO Title', maxLength: 60, note: 'Overwrites page "Title" field for SEO use.' }),
      description: field.textarea({ label: 'SEO Description', maxLength: 160, note: 'Overwrites hero "Copy" field for SEO use.' }),
      image: field.media({ label: 'SEO Image', accept: ['image'] }),
    },
    admin: {
      hidden: field.toggle(),
      noindex: field.toggle({ label: 'NoIndex' }),
    },
  },

  // Admin settings sit with title and slug; the hero renders like a panel, so it sits with them.
  // The admin's Pages: /admin/pages, first in the sidebar.
  editor: { path: 'pages', title: 'Pages', icon: 'pages', noun: 'page', pageBoxes: ['admin'], leadBoxes: ['hero'] },

  seo: {
    title: (page) => page.boxes.seo.title || page.title,
    description: (page) => page.boxes.seo.description || plainText(page.boxes.hero.copy),
    image: (page) => page.boxes.seo.image,
    noindex: (page) => page.boxes.admin.noindex,
  },

  jsonLd: (page) => ({
    '@type': 'WebPage',
    headline: page.title,
    description: page.boxes.seo.description || plainText(page.boxes.hero.copy) || undefined,
  }),

  hidden: (page) => page.boxes.admin.hidden,

  hooks: {
    // theme: DO_Landing_Page::onsave()
    beforeSave: (page) => (page.slug === 'home' ? { ...page, title: 'Home' } : page),
  },
});

export type LandingPageType = typeof landingPage;

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extendContentType, rootTypeOf } from '../src/content-type.ts';
import { field } from '../src/fields.ts';
import { readPage } from '../src/document.ts';
import { landingPage } from '../src/pages/landing-page.ts';
import { accordion } from '../src/panels/accordion.panel.ts';
import { text } from '../src/panels/text.panel.ts';
import { landingPage as siteLandingPage } from '../examples/next-site/sites/default/content-types/landing-page.ts';

const stored = (boxes: Record<string, unknown>) => ({ id: 'p1', contentType: 'landing_page', slug: 'about', title: 'About', boxes, panels: [] });

test('extendContentType: boxes merge field by field; the name and the rest carry over', () => {
  const extended = extendContentType(landingPage, {
    boxes: { admin: { css: field.text() }, extra: { note: field.text() } },
    label: 'Page',
  });
  assert.equal(extended.name, 'landing_page');
  assert.equal(extended.label, 'Page');
  assert.equal(extended.route, landingPage.route);
  assert.deepEqual(Object.keys(extended.boxes.admin), ['hidden', 'noindex', 'css']);
  assert.deepEqual(Object.keys(extended.boxes), ['hero', 'seo', 'admin', 'extra']);
  assert.equal(extended.panels, landingPage.panels);
  assert.equal(rootTypeOf(extended), landingPage);
  assert.equal(rootTypeOf(extendContentType(extended, {})), landingPage);
  assert.equal(rootTypeOf(landingPage), landingPage);
  // The base is untouched.
  assert.deepEqual(Object.keys(landingPage.boxes.admin), ['hidden', 'noindex']);
});

test('Cera’s landing page lists no panels: a site gives it the ones it uses', () => {
  assert.deepEqual(landingPage.panels, []);
  const extended = extendContentType(landingPage, { panels: [text, accordion] });
  assert.deepEqual(extended.panels.map((panel) => panel.type), ['cera/text', 'cera/accordion']);
  const { page, issues } = readPage(extended, {
    ...stored({}),
    panels: [
      { id: 'a', type: 'cera/text', v: 1, data: { title: 'Hi' } },
      { id: 'b', type: 'cera/tabs', v: 1, data: {} },
    ],
  });
  // A stored panel the type doesn't list is kept in the database but not shown, with a warning.
  assert.deepEqual(page.panels.map((panel) => panel.type), ['cera/text']);
  assert.deepEqual(issues.map((issue) => [issue.code, issue.panelId]), [['unknown-panel', 'b']]);
});

test('extendContentType: a field of the same name replaces the base’s; the base’s functions get the extended page', () => {
  const extended = extendContentType(landingPage, { boxes: { seo: { title: field.text({ label: 'Search title', maxLength: 70 }) } } });
  assert.equal(extended.boxes.seo.title.meta.label, 'Search title');
  const page = readPage(extended, stored({ seo: { title: 'Find me' } })).page;
  assert.equal(extended.seo?.title?.(page), 'Find me');
});

test('extendContentType: pages saved with the base read with the extension (new fields get their defaults), and back', () => {
  const fromBase = readPage(siteLandingPage, stored({ admin: { hidden: true } }));
  assert.equal(fromBase.page.boxes.admin.hidden, true);
  assert.equal(fromBase.page.boxes.admin.schemaType, 'WebPage');
  assert.deepEqual(fromBase.page.boxes.admin.breadcrumbs, []);
  const fromSite = readPage(landingPage, stored({ admin: { hidden: false, schemaType: 'AboutPage' } }));
  assert.equal(fromSite.page.boxes.admin.hidden, false);
  // The site's override of jsonLd wins; Cera's is WebPage.
  assert.equal(siteLandingPage.jsonLd?.(readPage(siteLandingPage, stored({ admin: { schemaType: 'AboutPage' } })).page)['@type'], 'AboutPage');
  assert.equal(landingPage.jsonLd?.(fromSite.page)['@type'], 'WebPage');
});

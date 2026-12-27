// The page's address under the title in the editor's top bar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { renderToStaticMarkup } from 'react-dom/server';
import { PageEditor, type PageEditorProps } from '../src/admin/PageEditor.tsx';
import { landingPage } from '../src/pages/landing-page.ts';

const page = { id: '11111111-1111-4111-8111-111111111111', contentType: 'landing_page', slug: 'about', title: 'About', boxes: {}, panels: [] };

/** The address element's markup, or undefined when there is none. */
function address(props: Partial<PageEditorProps>) {
  const html = renderToStaticMarkup(
    <PageEditor contentType={landingPage} page={page} version={1} published={false} publicHref={(slug) => `https://example.com/${slug}`} onSave={async () => assert.fail('not saved')} {...props} />,
  );
  return /<(?:a|span) class="cera-topbar__address".*?<\/(?:a|span)>/.exec(html)?.[0];
}

test('a published page links to its live address, which opens in a new tab', () => {
  const link = address({ published: true, liveSlug: 'about' })!;
  assert.match(link, /^<a /);
  assert.match(link, /href="https:\/\/example\.com\/about" target="_blank"/);
  assert.match(link, />https:\/\/example\.com\/about<\/a>$/);
});

test('a changed slug that isn’t published yet doesn’t move the link', () => {
  assert.match(address({ page: { ...page, slug: 'about-us' }, published: true, liveSlug: 'about' })!, /href="https:\/\/example\.com\/about"/);
});

test('an unpublished page shows where it will be, without a link', () => {
  const text = address({})!;
  assert.match(text, /^<span /);
  assert.match(text, />https:\/\/example\.com\/about<\/span>$/);
});

test('no address without a slug, or for a type with no page on the site', () => {
  assert.equal(address({ page: { ...page, slug: '' }, version: 0 }), undefined);
  assert.equal(address({ publicHref: undefined, published: true, liveSlug: 'about' }), undefined);
});
